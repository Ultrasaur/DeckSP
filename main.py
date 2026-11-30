import asyncio
import json
import hashlib
import os
import re
import subprocess
import time
import shutil
import stat
import tempfile
import zipfile
from pathlib import PurePosixPath
from urllib.request import Request, urlopen
from EelParser import EELParser
from ddc import VdcDbHandler
from extendedsettings import ExtendedSettings
from settings import SettingsManager

from env import env
from jdspproxy import JdspProxy
from utils import SettingDef, compare_versions, flatpak_CMD, get_xauthority, wrap_error, restart_wireplumber

import decky

APPLICATION_ID = "me.timschneeberger.jdsp4linux"
DECKSP_BUILD_ID = '1.2.1'
JDSP_LOG_DIR =  os.path.join(decky.DECKY_PLUGIN_LOG_DIR, 'jdsp')
JDSP_LOG = os.path.join(JDSP_LOG_DIR, 'jdsp.log')
JDSP_MIN_VER = '2.7.0'

log = decky.logger

"""
------------------------------------------------------------------------------------------------------------------------------
Setting definitions
"""
class Setting(SettingDef):
    ENABLE_IN_DESKTOP = 'enableInDesktop'
    DSP_PAGE_ORDER = 'dspPageOrder'
    UPDATE_CHANNEL = 'updateChannel'
    INSTALLED_TESTING_ASSET_DIGEST = 'installedTestingAssetDigest'
    DISABLE_PROFILE_TOAST = 'disableProfileToasts'
    RESTART_PIPELINE_ON_DEVICE = 'restartPipelineOnDeviceDetect'

    class Defaults:
        ENABLE_IN_DESKTOP = True
        UPDATE_CHANNEL = 'stable'
        RESTART_PIPELINE_ON_DEVICE = []
        

class ProfileSetting(SettingDef):
    MANUAL_PRESET = 'manualPreset'
    USE_MANUAL = 'useManual'
    WATCHED_APPS = 'watchedApps'

    class Defaults:
        USE_MANUAL = False
        WATCHED_APPS = {}
"""
------------------------------------------------------------------------------------------------------------------------------
"""

class OnDisk:
    @classmethod
    def init_user(cls, user_id, account_name):
        cls.user = cls.User(user_id, account_name)
    
    class User:
        def __init__(self, user_id, account_name):
            dir = os.path.join(decky.DECKY_PLUGIN_SETTINGS_DIR, f'{account_name}_{user_id}')
            if not os.path.exists(dir):
                os.makedirs(dir)
            self.directory = dir
            self.settings = ExtendedSettings(name="settings", settings_directory=dir)
            self.profiles = ExtendedSettings(name="profiles-data", settings_directory=dir)
            self.vdc_db_selections = ExtendedSettings(name='vdc-db-selections', settings_directory=dir)
            self.eel_cache = ExtendedSettings(name='eel-parameters', settings_directory=dir)
            self.eq_profile_preamp = ExtendedSettings(name='eq-profile-preamp', settings_directory=dir)
    
    class Shared:
        def __init__(self):
            self.user_map = SettingsManager(name='user-map', settings_directory=decky.DECKY_PLUGIN_SETTINGS_DIR)
    
    shared = Shared()

class Plugin:
    jdsp: JdspProxy = None
    jdsp_install_state = False
    current_preset = ''
    vdc_handler: VdcDbHandler
    eel_parser: EELParser

    async def _main(self):
        log.info('Starting plugin backend...')
        self._remove_legacy_settings()
        if not os.path.exists(JDSP_LOG_DIR):
            os.makedirs(JDSP_LOG_DIR)

        self.jdsp = JdspProxy(APPLICATION_ID, log)

        if(self._handle_jdsp_install()):
            self.jdsp_install_state = True
            log.info('Plugin ready')
        else:
            log.error('Problem with JamesDSP installation')

    async def _uninstall(self):
        log.info('Uninstalling plugin...')

        flatpak_CMD(['kill', APPLICATION_ID], noCheck=True)
        try: 
            log.info('Uninstalling JamesDSP...')
            flatpak_CMD(['--user', '-y', 'uninstall', APPLICATION_ID])
            log.info("JamesDSP uninstalled successfully")

        except subprocess.CalledProcessError as e:
            log.error('Problem uninstalling JamesDSP')
            log.error(e.stderr)

    async def _unload(self):
        log.info('Unloading plugin...')
        flatpak_CMD(['kill', APPLICATION_ID], noCheck=True)
        
    def _init_defaults(self):
        OnDisk.user.settings.setDefaults(Setting.defaults())
        OnDisk.user.profiles.setDefaults(ProfileSetting.defaults())
        # The previous default was always disabled and had no UI control.
        # Migrate existing users once, without overriding their later choice.
        if not OnDisk.user.settings.getSetting('desktopEqSettingMigrated'):
            OnDisk.user.settings.setSetting(Setting.ENABLE_IN_DESKTOP, True)
            OnDisk.user.settings.setSetting('desktopEqSettingMigrated', True)    
        
    def _handle_jdsp_install(self):
        """Check the local JamesDSP installation without accessing the network."""
        log.info('Checking local JamesDSP installation...')
        try:
            flatpak_list = flatpak_CMD(['list', '--user', '--app', '--columns=application,version'])
            installed_version = ''

            for line in flatpak_list.stdout.splitlines():
                fields = line.split()
                if fields and fields[0] == APPLICATION_ID:
                    installed_version = fields[1] if len(fields) > 1 else ''
                    break

            if not installed_version:
                log.warning('JamesDSP is not installed. Skipping online installation.')
                return False

            log.info(f'JamesDSP version {installed_version} is installed')
            if compare_versions(installed_version, JDSP_MIN_VER) < 0:
                log.warning(
                    f'JamesDSP {installed_version} is older than required {JDSP_MIN_VER}. '
                    'Automatic online updates are disabled.'
                )
                return False

            return True

        except subprocess.CalledProcessError as e:
            log.error(f'Unable to check local JamesDSP installation: {e.stderr}')
            return False

    def _eq_script_file_info(self, path):
        info = {'path': path, 'exists': os.path.isfile(path)}
        if not info['exists']:
            return info
        try:
            stat_result = os.stat(path)
            digest = hashlib.sha256()
            with open(path, 'rb') as script_file:
                for chunk in iter(lambda: script_file.read(1024 * 1024), b''):
                    digest.update(chunk)
            info.update({
                'size': stat_result.st_size,
                'modified': time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(stat_result.st_mtime)),
                'sha256': digest.hexdigest()
            })
        except Exception as e:
            info['error'] = str(e)
        return info

    # general-frontend-call
    async def get_eq_script_diagnostics(self):
        active_profile = OnDisk.user.settings.getSetting('activeEqProfile') or 'Default'
        try:
            source = self._eq_profile_path(active_profile)
        except Exception:
            active_profile = 'Default'
            source = self._eq_profile_path('Default')

        liveprog_file_result = self.jdsp.get('liveprog_file')
        liveprog_enable_result = self.jdsp.get('liveprog_enable')
        liveprog_file_error = JdspProxy.has_error(liveprog_file_result)
        liveprog_enable_error = JdspProxy.has_error(liveprog_enable_result)
        liveprog_file = None if liveprog_file_error else (JdspProxy.unwrap(liveprog_file_result) or '').strip()
        liveprog_enable = None if liveprog_enable_error else (JdspProxy.unwrap(liveprog_enable_result) or '').strip()
        expected_destination = os.path.join(
            self._liveprog_dir(),
            'DeckSP_Default_EQ.eel' if active_profile == 'Default' else active_profile + '.eel'
        )
        destination = liveprog_file or expected_destination
        active_path_matches = bool(
            liveprog_file and os.path.realpath(liveprog_file) == os.path.realpath(expected_destination)
        )

        source_info = self._eq_script_file_info(source)
        destination_info = self._eq_script_file_info(destination)
        same_content = (
            source_info.get('exists') and destination_info.get('exists')
            and source_info.get('sha256') is not None
            and source_info.get('sha256') == destination_info.get('sha256')
        )
        if not source_info.get('exists'):
            status = 'bundled_script_missing'
        elif not destination_info.get('exists'):
            status = 'installed_script_missing'
        elif active_path_matches:
            # EELParser rewrites exposed slider values in the Liveprog copy, so byte hashes
            # can legitimately differ from the saved profile after a preamp adjustment.
            status = 'ok'
        else:
            status = 'content_mismatch'
        result = {
            'build_id': DECKSP_BUILD_ID,
            'active_profile': active_profile,
            'plugin_dir': decky.DECKY_PLUGIN_DIR,
            'source': source_info,
            'destination': destination_info,
            'same_content': bool(same_content),
            'status': status,
            'liveprog_file': liveprog_file,
            'liveprog_enable': liveprog_enable,
            'liveprog_file_error': JdspProxy.unwrap(liveprog_file_result) if liveprog_file_error else None,
            'liveprog_enable_error': JdspProxy.unwrap(liveprog_enable_result) if liveprog_enable_error else None
        }
        log.info(f'EQ script diagnostics: {json.dumps(result, ensure_ascii=False)}')
        return result

    def _eq_profiles_dir(self):
        return os.path.join(OnDisk.user.directory, 'eq-profiles')

    def _liveprog_dir(self):
        return os.path.expanduser('~/.var/app/me.timschneeberger.jdsp4linux/config/jamesdsp/liveprog')

    def _safe_eq_profile_name(self, name):
        name = str(name or '').strip()
        if not name or name.lower() == 'default' or len(name) > 64:
            raise ValueError('Invalid or reserved EQ profile name')
        if name in ('.', '..') or any(ch in name for ch in '/\\\\'):
            raise ValueError('EQ profile name contains invalid characters')
        if any(ord(ch) < 32 for ch in name):
            raise ValueError('EQ profile name contains control characters')
        return name

    def _eq_profile_path(self, name):
        if name == 'Default':
            return os.path.join(decky.DECKY_PLUGIN_DIR, 'assets', 'parametric_stereo_eq_8_controls.eel')
        safe_name = self._safe_eq_profile_name(name)
        directory = os.path.realpath(self._eq_profiles_dir())
        path = os.path.realpath(os.path.join(directory, safe_name + '.eel'))
        if os.path.dirname(path) != directory:
            raise ValueError('Invalid EQ profile path')
        return path

    def _install_bundled_eel_script(self):
        """Install the built-in Default and seed the writable Sony user profile once."""
        try:
            profile_dir = self._eq_profiles_dir()
            liveprog_dir = self._liveprog_dir()
            os.makedirs(profile_dir, exist_ok=True)
            os.makedirs(liveprog_dir, exist_ok=True)

            sony_destination = os.path.join(profile_dir, 'Sony Inzone H6 Air.eel')
            legacy_sony = os.path.join(liveprog_dir, 'Sony Inzone H6 Air.eel')
            sony_source = os.path.join(decky.DECKY_PLUGIN_DIR, 'assets', 'Sony Inzone H6 Air.eel')
            deleted_profiles = OnDisk.user.settings.getSetting('deletedEqProfiles') or []
            if not os.path.exists(sony_destination) and 'Sony Inzone H6 Air' not in deleted_profiles:
                seed_source = legacy_sony if os.path.isfile(legacy_sony) else sony_source
                if os.path.isfile(seed_source):
                    shutil.copy2(seed_source, sony_destination)
                    log.info('Initialized writable Sony Inzone H6 Air user profile')

            if os.path.isfile(sony_destination):
                with open(sony_destination, 'r', encoding='utf-8') as profile_file:
                    sony_contents = profile_file.read()
                if 'DECKSP_EQ_DATA:' not in sony_contents and os.path.isfile(sony_source):
                    with open(sony_source, 'r', encoding='utf-8') as bundled_file:
                        metadata = next((line for line in bundled_file if line.startswith('// DECKSP_EQ_DATA:')), None)
                    if metadata:
                        with open(sony_destination, 'a', encoding='utf-8') as profile_file:
                            profile_file.write('\n' + metadata + '\n')

            default_source = self._eq_profile_path('Default')
            default_liveprog = os.path.join(liveprog_dir, 'DeckSP_Default_EQ.eel')
            if os.path.isfile(default_source) and not os.path.exists(default_liveprog):
                shutil.copy2(default_source, default_liveprog)
            return os.path.isfile(default_source) and os.path.isfile(default_liveprog)
        except Exception as e:
            log.exception(f'Unable to initialize EQ profiles: {e}')
            return False

    def _copy_eq_profile_to_liveprog(self, name):
        source = self._eq_profile_path(name)
        if not os.path.isfile(source):
            raise FileNotFoundError(f'EQ profile not found: {name}')
        liveprog_dir = self._liveprog_dir()
        os.makedirs(liveprog_dir, exist_ok=True)
        destination_name = 'DeckSP_Default_EQ.eel' if name == 'Default' else self._safe_eq_profile_name(name) + '.eel'
        destination = os.path.join(liveprog_dir, destination_name)
        temporary = destination + '.decksp-update'
        shutil.copy2(source, temporary)
        os.replace(temporary, destination)
        return destination

    def _activate_runtime_eel(self, source_path, preamp_settings=None):
        liveprog_dir = self._liveprog_dir()
        os.makedirs(liveprog_dir, exist_ok=True)
        with open(source_path, 'r', encoding='utf-8') as source:
            script = source.read()

        if preamp_settings is not None:
            for variable in ('preamp', 'left_offset'):
                value = float(preamp_settings.get(variable, 0.0))
                # Update both the Liveprog slider declaration and @init value.
                # Otherwise the DSP can start with the saved gain while the UI
                # still reports zero and overwrites it on the next interaction.
                script, declaration_count = re.subn(
                    rf'(?m)^{variable}:([-+]?\d+(?:\.\d+)?)',
                    f'{variable}:{value:.6g}',
                    script,
                    count=1
                )
                script, init_count = re.subn(
                    rf'(?m)^{variable}\s*=\s*[-+]?\d+(?:\.\d+)?\s*;',
                    f'{variable} = {value:.6g};',
                    script,
                    count=1
                )
                if declaration_count == 0 or init_count == 0:
                    raise RuntimeError(f'Could not apply saved {variable} before activating the EQ profile')
        runtime_path = os.path.join(liveprog_dir, f'DeckSP_runtime_{time.time_ns()}.eel')
        temporary = runtime_path + '.tmp'
        with open(temporary, 'w', encoding='utf-8') as output:
            output.write(script)
        os.replace(temporary, runtime_path)

        result = self.jdsp.set_and_commit('liveprog_file', runtime_path)
        if JdspProxy.has_error(result):
            try:
                os.remove(runtime_path)
            except OSError:
                pass
            raise RuntimeError(f'JamesDSP rejected EQ script: {JdspProxy.unwrap(result)}')

        verify_result = self.jdsp.get('liveprog_file')
        if JdspProxy.has_error(verify_result):
            raise RuntimeError(f'Could not verify the active Liveprog script: {JdspProxy.unwrap(verify_result)}')
        active_path = (JdspProxy.unwrap(verify_result) or '').strip()
        if active_path != runtime_path:
            raise RuntimeError(f'JamesDSP reports a different Liveprog script: {active_path or "(empty)"}')

        return runtime_path

    def _load_eq_profile(self, name):
        path = self._copy_eq_profile_to_liveprog(name)
        preamp_settings = self._get_eq_profile_preamp_settings(name)
        runtime_path = self._activate_runtime_eel(path, preamp_settings)
        OnDisk.user.settings.setSetting('activeEqProfile', name)
        return {'name': name, 'path': runtime_path}

    # general-frontend-call
    async def get_eq_profiles(self):
        profile_dir = self._eq_profiles_dir()
        os.makedirs(profile_dir, exist_ok=True)
        profiles = [{'name': 'Default', 'built_in': True}]
        for filename in sorted(os.listdir(profile_dir), key=str.casefold):
            if filename.lower().endswith('.eel'):
                name = filename[:-4]
                if name and name.lower() != 'default' and os.path.isfile(os.path.join(profile_dir, filename)):
                    profiles.append({'name': name, 'built_in': False})
        active = OnDisk.user.settings.getSetting('activeEqProfile') or 'Default'
        if not any(item['name'] == active for item in profiles):
            active = 'Default'
        return {'profiles': profiles, 'active': active}

    # general-frontend-call
    async def get_eq_profile_script(self, name):
        try:
            path = self._eq_profile_path(name)
            if not os.path.isfile(path):
                raise FileNotFoundError(f'EQ profile not found: {name}')
            with open(path, 'r', encoding='utf-8') as source:
                return {'name': name, 'script': source.read()}
        except Exception as e:
            log.exception(f'Unable to read EQ profile {name}: {e}')
            return wrap_error(e)

    # general-frontend-call
    async def select_eq_profile(self, name):
        try:
            return self._load_eq_profile(name)
        except Exception as e:
            log.exception(f'Unable to select EQ profile {name}: {e}')
            return wrap_error(e)

    # general-frontend-call
    async def save_eq_profile(self, name, script, preamp_settings=None):
        try:
            name = self._safe_eq_profile_name(name)
            if not isinstance(script, str) or len(script.encode('utf-8')) > 262144:
                raise ValueError('EQ script is invalid or too large')
            if '@init' not in script or '@sample' not in script:
                raise ValueError('EQ script must contain @init and @sample sections')
            profile_dir = self._eq_profiles_dir()
            os.makedirs(profile_dir, exist_ok=True)
            destination = self._eq_profile_path(name)
            temporary = destination + '.decksp-save'
            with open(temporary, 'w', encoding='utf-8') as output:
                output.write(script)
            os.replace(temporary, destination)
            deleted_profiles = OnDisk.user.settings.getSetting('deletedEqProfiles') or []
            if name in deleted_profiles:
                deleted_profiles.remove(name)
                OnDisk.user.settings.setSetting('deletedEqProfiles', deleted_profiles)
            # Only overwrite per-profile preamp values when the caller
            # explicitly supplies them (new-profile creation). Editing an
            # existing EQ must preserve its current preamp settings.
            if isinstance(preamp_settings, dict):
                OnDisk.user.eq_profile_preamp.setMultipleSettings({name: {
                    'preamp': float(preamp_settings.get('preamp', 0.0)),
                    'left_offset': float(preamp_settings.get('left_offset', 0.0))
                }})
            active = OnDisk.user.settings.getSetting('activeEqProfile') or 'Default'
            return {'name': name, 'saved': True, 'active': active == name}
        except Exception as e:
            log.exception(f'Unable to save EQ profile {name}: {e}')
            return wrap_error(e)

    # general-frontend-call
    async def delete_eq_profile(self, name):
        try:
            name = self._safe_eq_profile_name(name)
            active = OnDisk.user.settings.getSetting('activeEqProfile') or 'Default'
            if active == name:
                self._load_eq_profile('Default')
            path = self._eq_profile_path(name)
            if not os.path.isfile(path):
                raise FileNotFoundError(f'EQ profile not found: {name}')
            os.remove(path)
            OnDisk.user.eq_profile_preamp.removeSetting(name)
            deleted_profiles = OnDisk.user.settings.getSetting('deletedEqProfiles') or []
            if name not in deleted_profiles:
                deleted_profiles.append(name)
                OnDisk.user.settings.setSetting('deletedEqProfiles', deleted_profiles)
            liveprog_copy = os.path.join(self._liveprog_dir(), name + '.eel')
            if os.path.isfile(liveprog_copy):
                os.remove(liveprog_copy)
            OnDisk.user.eel_cache.removeSetting(liveprog_copy)
            OnDisk.user.eel_cache.commit()
            return {'name': name, 'deleted': True, 'active': active == name}
        except Exception as e:
            log.exception(f'Unable to delete EQ profile {name}: {e}')
            return wrap_error(e)

    def _clean_eel_cache(self):
        deleted = False
        for path in list(OnDisk.user.eel_cache.settings.keys()):
            if not os.path.exists(path):
                del OnDisk.user.eel_cache.settings[path]
                deleted = True
        if deleted: OnDisk.user.eel_cache.commit()

    def _update_eel_cache_and_reload_jdsp(self):
        runtime_path = self._activate_runtime_eel(self.eel_parser.path)
        self.eel_parser.path = runtime_path
        OnDisk.user.eel_cache.setSetting(runtime_path, self.eel_parser.cache)
        return runtime_path

    def _get_jdsp_all_and_apply_vdc_from_db(self, preset_name):
        vdc_path = self.jdsp.get('ddc_file').get('jdsp_result', '').strip()
        try:
            if self.vdc_handler.is_proxy_path(vdc_path): # using database proxy file
                self.jdsp.set_and_commit('ddc_file', '/home/deck/.var/app/me.timschneeberger.jdsp4linux/config/jamesdsp/vdc') # setting this empty or any random string doesnt actually clear the effect for some reason, but this works, so set it first
                self.jdsp.set_and_commit('ddc_file', '')
    
                selected_vdc_id = OnDisk.user.vdc_db_selections.getSetting(preset_name)
                if self.vdc_handler.set_and_commit(selected_vdc_id): # vdc id is in database. if this is false empty string is set for the jdsp param
                    self.jdsp.set_and_commit('ddc_file', self.vdc_handler._jdsp_proxy_path)
                else: 
                    OnDisk.user.vdc_db_selections.removeSetting(preset_name)
        except Exception as e:
            return wrap_error(e)
        return self.jdsp.get_all()
    
    # changes from 1.0.0
    def _rename_legacy_presets(self, user_id):
        presets_res = self.jdsp.get_presets()
        if JdspProxy.has_error(presets_res):
            log.info(f'Problem getting presets when trying to update legacy: {JdspProxy.unwrap(presets_res)}')
            
        presets = JdspProxy.unwrap(presets_res).splitlines()
        regex = re.compile(r"^(decksp).(user|game):(.+)$")
        
        for _, preset in enumerate(presets):
            match = regex.search(preset)
            if match:
                decksp_prefix, profile_type, profile_id = match.groups()
                if profile_type == 'user': profile_type = 'custom'
                rename_res = self.jdsp.rename_preset(preset, f'{decksp_prefix}.{user_id}.{profile_type}:{profile_id}')
                if JdspProxy.has_error(rename_res):
                    log.info(f'Problem renaming legacy jdsp preset {preset}: {JdspProxy.unwrap(rename_res)}')
    
    # changes from 1.0.0
    def _remove_legacy_settings(self):
        legacy_settings_path = os.path.join(decky.DECKY_PLUGIN_SETTINGS_DIR, 'settings.json')
        if os.path.exists(legacy_settings_path):
            try:
                os.remove(legacy_settings_path) 
            except Exception as e:    
                log.error(f'Error trying to remove legacy settings: {e}')
        
    """
    ===================================================================================================================================
    FRONTEND CALLED METHODS
    ===================================================================================================================================

    
    ------------------------------------------
    General plugin methods
    ------------------------------------------
    return any value or dictionary with an 'error' property

    Annotation: 'general-frontend-call'
    """

    # general-frontend-call
    async def start_jdsp(self):
        if not self.jdsp_install_state:
            return False
        
        log.info(f'Starting JamesDSP... See process logs at {JDSP_LOG}')
        
        xauth = get_xauthority()
        new_env = env.copy()
        # run without gui
        new_env['QT_QPA_PLATFORM'] = 'offscreen'
        if xauth: new_env['XAUTHORITY'] = xauth
        flatpak_CMD(['kill', APPLICATION_ID], noCheck=True)
        with open(JDSP_LOG, "w") as jdsp_log:
            subprocess.Popen(f'flatpak --user run {APPLICATION_ID} --tray', stdout=jdsp_log, stderr=jdsp_log, shell=True, env=new_env, universal_newlines=True)
        return True # assume process has started ignoring errors so that the frontend doesn't hang. the jdsp process errors will be logged in its own file

    # general-frontend-call
    async def kill_jdsp(self):
        log.info('Killing JamesDSP')
        flatpak_CMD(['kill', APPLICATION_ID], noCheck=True)
        
    async def force_pw_relink(self):
        timeout = 5
        log.info('Attempting to relink pipewire')

        try:
            jdspRunning = APPLICATION_ID in flatpak_CMD(["ps", "--columns=application"]).stdout
        except Exception:
            msg = "Failed to detect if JamesDSP is running before attempting to restart wireplumber"
            log.error(msg)
            return wrap_error(msg)
        try:
            if jdspRunning:
                log.info('Killing JamesDSP')
                flatpak_CMD(['kill', APPLICATION_ID])
        except Exception:
            msg = "Failed to kill JamesDSP before attempting to restart wireplumber"
            log.error(msg)
            return wrap_error(msg)
    
        try:
            log.info('Restarting wireplumber')
            await restart_wireplumber(timeout, 2)
            log.info('Wireplumber restarted')
            await self.start_jdsp()
        except Exception as e:
            log.error(str(e))
            return wrap_error(e)

    # general-frontend-call
    async def init_user(self, userId, accountName, personaName):
        OnDisk.init_user(userId, accountName)
        OnDisk.shared.user_map.setSetting(userId, [accountName, personaName])
        self._init_defaults()
        previous_script = ''
        if self.jdsp_install_state:
            previous_result = self.jdsp.get('liveprog_file')
            if not JdspProxy.has_error(previous_result):
                previous_script = (JdspProxy.unwrap(previous_result) or '').strip()
        self._clean_eel_cache()
        self._install_bundled_eel_script()

        active_profile = OnDisk.user.settings.getSetting('activeEqProfile')
        if not active_profile:
            previous_name = os.path.basename(previous_script)
            active_profile = 'Sony Inzone H6 Air' if previous_name == 'Sony Inzone H6 Air.eel' else 'Default'
            OnDisk.user.settings.setSetting('activeEqProfile', active_profile)
        if active_profile != 'Default' and not os.path.isfile(self._eq_profile_path(active_profile)):
            active_profile = 'Default'
            OnDisk.user.settings.setSetting('activeEqProfile', active_profile)
        if self.jdsp_install_state:
            try:
                self._load_eq_profile(active_profile)
            except Exception as e:
                log.exception(f'Unable to restore active EQ profile {active_profile}: {e}')
        self.vdc_handler = VdcDbHandler(os.path.join(decky.DECKY_PLUGIN_DIR, 'resources', 'DDCData.json'))
        log.info(f'User {accountName} ({userId}) logged in')
        return OnDisk.user.settings.settings
    
    # general-frontend-call
    async def set_settings(self, settings):
        OnDisk.user.settings.setMultipleSettings(settings)

    # general-frontend-call
    async def flatpak_repair(self):
        try:
            flatpak_CMD(['repair', '--user'])
            return
        except subprocess.CalledProcessError as e:
            log.error(e.stderr)
            return wrap_error(e.stderr)

    # general-frontend-call
    async def set_app_watch(self, appId, watch):
        watched = OnDisk.user.profiles.getSetting(ProfileSetting.WATCHED_APPS)
        watched[appId] = watch
        OnDisk.user.profiles.setSetting(ProfileSetting.WATCHED_APPS, watched)

    # general-frontend-call
    async def init_profiles(self, globalPreset, currentUser):
        if OnDisk.user.profiles.getSetting(ProfileSetting.MANUAL_PRESET) is None:
            OnDisk.user.profiles.setSetting(ProfileSetting.MANUAL_PRESET, globalPreset)

        self._rename_legacy_presets(currentUser) # changes from 1.0.0
        presets = self.jdsp.get_presets()
        if JdspProxy.has_error(presets):
            return wrap_error(presets)

        return { 
            'manualPreset': OnDisk.user.profiles.getSetting(ProfileSetting.MANUAL_PRESET), 
            'allPresets': presets['jdsp_result'], 
            'watchedGames': OnDisk.user.profiles.getSetting(ProfileSetting.WATCHED_APPS),
            'manuallyApply': OnDisk.user.profiles.getSetting(ProfileSetting.USE_MANUAL) 
        }

    # general-frontend-call
    async def set_manually_apply_profiles(self, useManual):
        OnDisk.user.profiles.settings[ProfileSetting.USE_MANUAL] = useManual
    
    # general-frontend-call
    def _get_eq_profile_preamp_settings(self, profile_name, defaults=None):
        profile_settings = OnDisk.user.eq_profile_preamp.getSetting(profile_name)
        if not isinstance(profile_settings, dict):
            defaults = defaults or {}
            profile_settings = {
                'preamp': float(defaults.get('preamp', 0.0)),
                'left_offset': float(defaults.get('left_offset', 0.0))
            }
            OnDisk.user.eq_profile_preamp.setMultipleSettings({profile_name: profile_settings})
        return profile_settings

    def _save_eq_profile_preamp_value(self, profile_name, param_name, value):
        if param_name not in ('preamp', 'left_offset'):
            return
        profile_settings = OnDisk.user.eq_profile_preamp.getSetting(profile_name)
        if not isinstance(profile_settings, dict):
            profile_settings = {'preamp': 0.0, 'left_offset': 0.0}
        profile_settings[param_name] = float(value)
        OnDisk.user.eq_profile_preamp.setMultipleSettings({profile_name: profile_settings})

    # general-frontend-call
    async def get_eel_params_and_desc(self, path, profileId):
        if path == '':
            return {'description': '', 'parameters': []}
        self.eel_parser = EELParser(path, OnDisk.user.eel_cache.getSetting(path, {}), profileId)

        # Preamp belongs to the selected EQ profile, not the active game profile.
        # Keep it in plugin settings and reapply it after the regular EEL cache loads.
        active_eq_profile = OnDisk.user.settings.getSetting('activeEqProfile') or 'Default'
        legacy_preamp = {
            parameter['variable_name']: parameter['current_value']
            for parameter in self.eel_parser.parameters
            if parameter['variable_name'] in ('preamp', 'left_offset')
        }
        profile_preamp = self._get_eq_profile_preamp_settings(active_eq_profile, legacy_preamp)
        for parameter in self.eel_parser.parameters:
            name = parameter['variable_name']
            if name in ('preamp', 'left_offset'):
                value = profile_preamp.get(name, parameter['default_value'])
                try:
                    value = float(value)
                except (TypeError, ValueError):
                    value = parameter['default_value']
                value = max(parameter['min'], min(parameter['max'], value))
                self.eel_parser.set_and_commit(name, value)

        runtime_path = self._update_eel_cache_and_reload_jdsp()
        return {'description': self.eel_parser.description, 'parameters': self.eel_parser.parameters, 'path': runtime_path}

    # general-frontend-call
    async def set_eel_param(self, paramName, value):
        self.eel_parser.set_and_commit(paramName, value)
        if paramName in ('preamp', 'left_offset'):
            active_eq_profile = OnDisk.user.settings.getSetting('activeEqProfile') or 'Default'
            self._save_eq_profile_preamp_value(active_eq_profile, paramName, value)
        return {'path': self._update_eel_cache_and_reload_jdsp()}
    
    # general-frontend-call
    async def reset_eel_params(self):
        self.eel_parser.reset_to_defaults()
        active_eq_profile = OnDisk.user.settings.getSetting('activeEqProfile') or 'Default'
        for parameter in self.eel_parser.parameters:
            name = parameter['variable_name']
            if name in ('preamp', 'left_offset'):
                self._save_eq_profile_preamp_value(active_eq_profile, name, parameter['current_value'])
        return {'path': self._update_eel_cache_and_reload_jdsp()}
    
    # general-frontend-call
    async def set_vdc_db_selection(self, vdcId, presetName): 
        jdsp_error = JdspProxy.has_error(await self.set_jdsp_param('ddc_file', ''))
        if jdsp_error: return wrap_error('Failed setting jdsp ddc_file empty for reload')
        if self.vdc_handler.set_and_commit(vdcId):
            jdsp_error = JdspProxy.has_error(await self.set_jdsp_param('ddc_file', self.vdc_handler._jdsp_proxy_path))
            if jdsp_error: return wrap_error('Failed reloading jdsp ddc_file')
            OnDisk.user.vdc_db_selections.setSetting(presetName, vdcId)
        else: 
            OnDisk.user.vdc_db_selections.removeSetting(presetName)
            return wrap_error(f'Could not find vdc id: {vdcId} in the database')
    
    # general-frontend-call
    async def get_vdc_db_selections(self):
        return OnDisk.user.vdc_db_selections.settings
        

    # general-frontend-call
    async def check_decksp_update(self, channel='stable'):
        """Check the selected published release without downloading or installing it."""
        if channel not in ('stable', 'testing'):
            return wrap_error('Unsupported update channel')
        try:
            request = Request(
                f'https://api.github.com/repos/Ultrasaur/DeckSP/releases/tags/{channel}',
                headers={
                    'Accept': 'application/vnd.github+json',
                    'X-GitHub-Api-Version': '2022-11-28',
                    'User-Agent': f'DeckSP-{channel}-updater'
                }
            )
            with urlopen(request, timeout=30) as response:
                release = json.loads(response.read(2 * 1024 * 1024 + 1).decode('utf-8'))
            is_testing = channel == 'testing'
            if (release.get('tag_name') != channel
                    or release.get('draft')
                    or bool(release.get('prerelease')) != is_testing):
                raise RuntimeError(f'The published {channel} release metadata is not valid.')
            asset = next((item for item in release.get('assets', []) if item.get('name') == 'DeckSP.zip'), None)
            if not asset or not asset.get('browser_download_url'):
                raise RuntimeError(f'The published {channel} release has no DeckSP.zip asset.')

            if channel == 'stable':
                match = re.search(r'([0-9]+[.][0-9]+[.][0-9]+)', release.get('name') or '')
                if not match:
                    raise RuntimeError('The stable release does not contain a semantic version number.')
                latest_version = match.group(1)
                update_available = compare_versions(latest_version, DECKSP_BUILD_ID) > 0
            else:
                latest_version = release.get('name') or 'Testing build'
                latest_digest = asset.get('digest') or ''
                installed_digest = OnDisk.user.settings.getSetting(Setting.INSTALLED_TESTING_ASSET_DIGEST) or ''
                update_available = not installed_digest or latest_digest != installed_digest

            return {
                'channel': channel,
                'current_version': DECKSP_BUILD_ID,
                'latest_version': latest_version,
                'update_available': update_available,
                'reinstall_available': not update_available,
                'release_url': release.get('html_url') or '',
            }
        except Exception as e:
            log.exception(f'DeckSP {channel} update check failed')
            return wrap_error(f'Update check failed: {e}')

    # general-frontend-call
    async def update_decksp_build(self, channel='stable', force_reinstall=False):
        """Download and safely install the selected stable or testing release."""
        if channel not in ('stable', 'testing'):
            return wrap_error('Unsupported update channel')
        is_testing = channel == 'testing'
        release_url = f'https://api.github.com/repos/Ultrasaur/DeckSP/releases/tags/{channel}'
        max_archive_size = 50 * 1024 * 1024
        stage = 'reading GitHub release information'

        try:
            request = Request(
                release_url,
                headers={
                    'Accept': 'application/vnd.github+json',
                    'X-GitHub-Api-Version': '2022-11-28',
                    'User-Agent': f'DeckSP-{channel}-updater'
                }
            )
            with urlopen(request, timeout=45) as response:
                release_data = response.read(2 * 1024 * 1024 + 1)
            if len(release_data) > 2 * 1024 * 1024:
                raise RuntimeError('GitHub release metadata is unexpectedly large.')
            release = json.loads(release_data.decode('utf-8'))

            if (release.get('tag_name') != channel or release.get('draft')
                    or bool(release.get('prerelease')) != is_testing):
                raise RuntimeError(f'The {channel} release metadata is not valid.')
            asset = next((item for item in release.get('assets', []) if item.get('name') == 'DeckSP.zip'), None)
            if asset is None or not asset.get('browser_download_url'):
                raise RuntimeError(f'DeckSP.zip was not found in the {channel} release.')
            release_version = release.get('name') or 'Testing build'
            if channel == 'stable':
                version_match = re.search(r'([0-9]+[.][0-9]+[.][0-9]+)', release.get('name') or '')
                if not version_match:
                    raise RuntimeError('The stable release does not contain a semantic version number.')
                release_version = version_match.group(1)
                if compare_versions(release_version, DECKSP_BUILD_ID) <= 0 and not force_reinstall:
                    raise RuntimeError(f'No newer stable version is available. Current version: {DECKSP_BUILD_ID}. Use reinstall to install it again.')
            elif not force_reinstall:
                latest_digest = asset.get('digest') or ''
                installed_digest = OnDisk.user.settings.getSetting(Setting.INSTALLED_TESTING_ASSET_DIGEST) or ''
                if installed_digest and latest_digest == installed_digest:
                    raise RuntimeError('No newer testing build is available. Use reinstall to install it again.')
            if asset.get('size', 0) > max_archive_size:
                raise RuntimeError('The update archive is unexpectedly large.')

            stage = 'downloading DeckSP.zip'
            download_request = Request(
                asset['browser_download_url'],
                headers={'User-Agent': f'DeckSP-{channel}-updater', 'Accept': 'application/octet-stream'}
            )
            with urlopen(download_request, timeout=90) as response:
                archive_data = response.read(max_archive_size + 1)
            if not archive_data:
                raise RuntimeError('GitHub returned an empty update archive.')
            if len(archive_data) > max_archive_size:
                raise RuntimeError('The downloaded update archive exceeds the size limit.')
            if asset.get('size') and len(archive_data) != asset['size']:
                raise RuntimeError(
                    f"Downloaded archive size does not match GitHub metadata "
                    f"({len(archive_data)} bytes received, {asset['size']} expected)."
                )

            plugin_dir = os.path.realpath(decky.DECKY_PLUGIN_DIR)
            if not os.path.isdir(plugin_dir):
                raise RuntimeError(f'Installed plugin directory does not exist: {plugin_dir}')

            # Decky Loader intentionally keeps the plugin root and plugin.json
            # owned by root while making the plugin's contents writable by deck.
            # Therefore, do not create files beside or replace the plugin folder.
            runtime_dir = os.path.realpath(decky.DECKY_PLUGIN_RUNTIME_DIR)
            if not os.path.isdir(runtime_dir):
                raise RuntimeError('DeckSP runtime directory does not exist.')
            stage = 'preparing update in DeckSP runtime storage'
            with tempfile.TemporaryDirectory(prefix='.DeckSP-update-', dir=runtime_dir) as temp_dir:
                archive_path = os.path.join(temp_dir, 'DeckSP.zip')
                staging_parent = os.path.join(temp_dir, 'staging')
                staging_root = os.path.join(staging_parent, 'DeckSP')
                backup_root = os.path.join(temp_dir, 'backup')
                os.makedirs(staging_root)
                os.makedirs(backup_root)
                with open(archive_path, 'wb') as archive_file:
                    archive_file.write(archive_data)

                stage = 'validating the ZIP archive'
                update_files = []
                with zipfile.ZipFile(archive_path, 'r') as archive:
                    seen_paths = set()
                    for info in archive.infolist():
                        member_path = PurePosixPath(info.filename)
                        if (member_path.is_absolute() or '..' in member_path.parts
                                or not member_path.parts or member_path.parts[0] != 'DeckSP'):
                            raise RuntimeError(f'Unsafe path in update archive: {info.filename}')
                        normalized = str(member_path)
                        if normalized in seen_paths:
                            raise RuntimeError(f'Duplicate path in update archive: {info.filename}')
                        seen_paths.add(normalized)
                        unix_mode = info.external_attr >> 16
                        if stat.S_ISLNK(unix_mode):
                            raise RuntimeError(f'Symbolic links are not allowed in update archive: {info.filename}')
                        if not member_path.parts[1:]:
                            continue
                        relative_parts = member_path.parts[1:]
                        destination = os.path.join(staging_root, *relative_parts)
                        if info.is_dir():
                            os.makedirs(destination, exist_ok=True)
                            continue
                        os.makedirs(os.path.dirname(destination), exist_ok=True)
                        with archive.open(info, 'r') as source, open(destination, 'wb') as target:
                            shutil.copyfileobj(source, target)
                        # Decky deliberately owns plugin.json as root. It is
                        # metadata for Decky itself and is not changed by updates.
                        if relative_parts == ('plugin.json',):
                            continue
                        update_files.append((relative_parts, destination))

                metadata_path = os.path.join(staging_root, 'plugin.json')
                frontend_path = os.path.join(staging_root, 'dist', 'index.js')
                backend_path = os.path.join(staging_root, 'main.py')
                if not all(os.path.isfile(path) for path in (metadata_path, frontend_path, backend_path)):
                    raise RuntimeError('The archive is missing required Decky plugin files.')
                with open(metadata_path, 'r', encoding='utf-8') as metadata_file:
                    metadata = json.load(metadata_file)
                if metadata.get('name') != 'DeckSP':
                    raise RuntimeError('The downloaded archive is not the DeckSP plugin.')

                # Preflight every destination before changing any installed file.
                # New files are allowed when their existing parent directory is writable.
                stage = 'preparing update in DeckSP runtime storage'
                backup_paths = []
                for index, (relative_parts, source_path) in enumerate(update_files):
                    destination = os.path.join(plugin_dir, *relative_parts)
                    parent = os.path.dirname(destination)
                    if (os.path.commonpath((plugin_dir, os.path.realpath(parent))) != plugin_dir
                            or not os.path.isdir(parent)):
                        raise RuntimeError(f'Update directory is missing or unsafe: {"/".join(relative_parts[:-1])}')
                    if os.path.islink(destination):
                        raise RuntimeError(f'Update target is a symbolic link: {"/".join(relative_parts)}')
                    if os.path.exists(destination):
                        if not os.path.isfile(destination):
                            raise RuntimeError(f'Update target is not a regular file: {"/".join(relative_parts)}')
                        if not os.access(destination, os.W_OK):
                            raise PermissionError(f'Update target is not writable: {"/".join(relative_parts)}')
                        backup_paths.append(os.path.join(backup_root, str(index)))
                    else:
                        if not os.access(parent, os.W_OK):
                            raise PermissionError(f'Update directory is not writable: {"/".join(relative_parts[:-1])}')
                        backup_paths.append(None)

                # Back up existing files first. New files are removed on rollback.
                # No root-owned directory or plugin metadata is replaced.
                for (relative_parts, source_path), backup_path in zip(update_files, backup_paths):
                    if backup_path is not None:
                        shutil.copy2(os.path.join(plugin_dir, *relative_parts), backup_path)

                stage = 'installing updated plugin files'
                installed_count = 0
                try:
                    for relative_parts, source_path in update_files:
                        destination = os.path.join(plugin_dir, *relative_parts)
                        with open(source_path, 'rb') as source, open(destination, 'wb') as target:
                            shutil.copyfileobj(source, target)
                        installed_count += 1
                except Exception:
                    log.exception('DeckSP file update failed; restoring original files')
                    for index in range(installed_count, -1, -1):
                        if index >= len(update_files):
                            continue
                        relative_parts = update_files[index][0]
                        destination = os.path.join(plugin_dir, *relative_parts)
                        backup_path = backup_paths[index]
                        try:
                            if backup_path is None:
                                if os.path.exists(destination):
                                    os.remove(destination)
                            else:
                                with open(backup_path, 'rb') as source, open(destination, 'wb') as target:
                                    shutil.copyfileobj(source, target)
                        except Exception:
                            log.exception(f'Failed to restore {"/".join(relative_parts)}')
                    raise

            # Keep the JamesDSP Liveprog copy in sync immediately after updating
            # the bundled asset. init_user() repeats this check on the next startup.
            if channel == 'testing' and asset.get('digest'):
                OnDisk.user.settings.setSetting(Setting.INSTALLED_TESTING_ASSET_DIGEST, asset['digest'])
            elif channel == 'stable':
                OnDisk.user.settings.setSetting(Setting.INSTALLED_TESTING_ASSET_DIGEST, '')
            eq_script_synced = self._install_bundled_eel_script()
            log.info(
                f'DeckSP {channel} build installed. '
                f'Bundled EQ script sync: {"success" if eq_script_synced else "failed"}. '
                'Restart now to load the updated plugin.'
            )
            return {
                'updated': True,
                'version': release_version,
                'eq_script_synced': eq_script_synced,
                'restart_required': True
            }
        except Exception as e:
            log.exception(f'DeckSP stable updater failed while {stage}')
            stage_codes = {
                'reading GitHub release information': ('UPD-001', 'release'),
                'downloading DeckSP.zip': ('UPD-002', 'download'),
                'validating the ZIP archive': ('UPD-003', 'archive'),
                'preparing update in DeckSP runtime storage': ('UPD-007', 'prepare'),
                'installing updated plugin files': ('UPD-004', 'install'),
            }
            code, label = stage_codes.get(stage, ('UPD-006', 'update'))
            if isinstance(e, PermissionError):
                reason = 'permission denied'
            elif isinstance(e, FileNotFoundError):
                reason = 'not found'
            elif isinstance(e, FileExistsError):
                reason = 'already exists'
            elif isinstance(e, OSError) and getattr(e, 'errno', None) == 28:
                reason = 'no space'
            elif isinstance(e, OSError) and getattr(e, 'errno', None) == 30:
                reason = 'read-only'
            elif isinstance(e, zipfile.BadZipFile):
                reason = 'bad ZIP'
            else:
                reason = type(e).__name__[:18]
            return wrap_error(f'{code}|{label}|{reason}')

    # general-frontend-call
    async def get_static_data(self):
        return { 'vdcDb': self.vdc_handler.get_frontend_db(), 'userMap': OnDisk.shared.user_map.settings }
    
    """
    ------------------------------------------
    JDSP specific methods
    ------------------------------------------
    return a JamesDSP cli result in a dictionary in the format of either...
    { 'jdsp_result': str } or { 'jdsp_error': str }

    Annotation: 'jdsp-frontend-call'
    """

    # jdsp-frontend-call
    async def set_jdsp_param(self, parameter, value):
        res = self.jdsp.set_and_commit(parameter, value)
        if not JdspProxy.has_error(res):
            self.jdsp.save_preset(self.current_preset)
        return res
    
    # jdsp-frontend-call
    async def set_jdsp_params(self, values):
        for parameter, value in values:
            res = self.jdsp.set_and_commit(parameter, value)
            if JdspProxy.has_error(res):
                return res
    
        self.jdsp.save_preset(self.current_preset)
        return JdspProxy.wrap_success_result('')

    # jdsp-frontend-call
    async def get_all_jdsp_param(self):
        return self._get_jdsp_all_and_apply_vdc_from_db(self.current_preset)

    # jdsp-frontend-call
    async def set_jdsp_defaults(self, defaultPreset):
        loadres = self.jdsp.load_preset(defaultPreset)                        # load the default preset settings
        if JdspProxy.has_error(loadres): return loadres
        saveres = self.jdsp.save_preset(self.current_preset)     # save the current preset with current settings
        if JdspProxy.has_error(saveres): return saveres
        return self.jdsp.get_all()

    # jdsp-frontend-call
    async def new_jdsp_preset(self, presetName, fromPresetName = None):
        if fromPresetName is not None: 
            loadres = self.jdsp.load_preset(fromPresetName)                   # load preset settings to copy
            if JdspProxy.has_error(loadres): return loadres
            saveres = self.jdsp.save_preset(presetName)                       # save the new preset with current settings
            if JdspProxy.has_error(saveres): return saveres
            return self.jdsp.load_preset(self.current_preset)    # reload the previous preset settings
        else: 
            return self.jdsp.save_preset(presetName)

    # jdsp-frontend-call
    async def delete_jdsp_preset(self, presetName):
        OnDisk.user.vdc_db_selections.removeSetting(presetName)
        return self.jdsp.delete_preset(presetName)

    # jdsp-frontend-call
    async def set_profile(self, presetName, isManual):
        if isManual:
            OnDisk.user.profiles.settings[ProfileSetting.MANUAL_PRESET] = presetName
        res = self.jdsp.load_preset(presetName)
        if JdspProxy.has_error(res): return res
        
        self.current_preset = presetName
        OnDisk.user.profiles.commit()
        return self._get_jdsp_all_and_apply_vdc_from_db(presetName)
    
    # jdsp-frontend-call
    async def create_default_jdsp_preset(self, defaultName):
        conf_file = os.path.expanduser(f'~/.var/app/{APPLICATION_ID}/config/jamesdsp/audio.conf')
        if os.path.exists(conf_file):
            try:
                os.remove(conf_file) # clear existing settings to ensure defaults    
            except Exception as e:    
                log.error(f'Error deleting audio.conf when trying to create default preset: {e}')
                raise e
        
        log.info('Creating default preset')
        return self.jdsp.save_preset(defaultName)

    """
    ===================================================================================================================================
    """