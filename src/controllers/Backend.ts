import { call } from '@decky/api';
import { parseJDSPAll } from '../lib/parseDspParams';
import { DSPParameter, DSPParameterCompResponse, DSPParameterEQParameters, DSPParameterType } from '../types/dspTypes';
import { formatDspValue } from '../lib/utils';
import { EELData, PluginSettings, Static } from '../types/types';

export type BackendMethod = PluginMethod | JDSPMethod;

export type PluginInitUserMethod = 'init_user';
export type PluginSetSettingMethod = 'set_settings';
export type PluginGetStaticDataMethod = 'get_static_data';
export type PluginStartJDSPMethod = 'start_jdsp';
export type PluginKillJDSPMethod = 'kill_jdsp';
export type PluginRelinkPW = 'force_pw_relink';
export type PluginSetAppWatchMethod = 'set_app_watch';
export type PluginInitProfilesMethod = 'init_profiles';
export type PluginSetManuallyApplyProfilesMethod = 'set_manually_apply_profiles';
export type PluginFlatpakRepairMethod = 'flatpak_repair';
export type PluginGetEELParamsAndDescMethod = 'get_eel_params_and_desc';
export type PluginSetEELParamMethod = 'set_eel_param';
export type PluginResetEELParamsMethod = 'reset_eel_params';
export type PluginGetVdcDbSelectionsMethod = 'get_vdc_db_selections';
export type PluginUpdateDeckSPBuildMethod = 'update_decksp_build';
export type PluginCheckDeckSPUpdateMethod = 'check_decksp_update';
export type PluginGetEqScriptDiagnosticsMethod = 'get_eq_script_diagnostics';
export type PluginSetVdcDbSelectionMethod = 'set_vdc_db_selection';
export type PluginGetEqProfilesMethod = 'get_eq_profiles';
export type PluginGetEqProfileScriptMethod = 'get_eq_profile_script';
export type PluginSelectEqProfileMethod = 'select_eq_profile';
export type PluginSaveEqProfileMethod = 'save_eq_profile';
export type PluginDeleteEqProfileMethod = 'delete_eq_profile';


export type PluginMethod =
    PluginInitUserMethod |
    PluginSetSettingMethod |
    PluginGetStaticDataMethod |
    PluginStartJDSPMethod |
    PluginKillJDSPMethod |
    PluginRelinkPW |
    PluginSetAppWatchMethod |
    PluginInitProfilesMethod |
    PluginSetManuallyApplyProfilesMethod |
    PluginFlatpakRepairMethod |
    PluginGetEELParamsAndDescMethod |
    PluginSetEELParamMethod |
    PluginResetEELParamsMethod |
    PluginGetVdcDbSelectionsMethod |
    PluginSetVdcDbSelectionMethod |
    PluginUpdateDeckSPBuildMethod |
    PluginCheckDeckSPUpdateMethod |
    PluginGetEqScriptDiagnosticsMethod |
    PluginGetEqProfilesMethod |
    PluginGetEqProfileScriptMethod |
    PluginSelectEqProfileMethod |
    PluginSaveEqProfileMethod |
    PluginDeleteEqProfileMethod;

export type PluginMethodArgs<Method extends PluginMethod> =
    Method extends PluginInitUserMethod ? [userId: string, accountName: string, personaName: string] :
    Method extends PluginStartJDSPMethod | PluginKillJDSPMethod | PluginRelinkPW | PluginFlatpakRepairMethod | PluginResetEELParamsMethod | PluginGetStaticDataMethod | PluginGetVdcDbSelectionsMethod | PluginGetEqProfilesMethod ? [] :
    Method extends PluginUpdateDeckSPBuildMethod ? [channel: 'stable' | 'testing', forceReinstall?: boolean] :
    Method extends PluginCheckDeckSPUpdateMethod ? [channel: 'stable' | 'testing'] :
    Method extends PluginSetSettingMethod ? [settings: Partial<PluginSettings>] :
    Method extends PluginSetAppWatchMethod ? [appId: string, watch: boolean] :
    Method extends PluginInitProfilesMethod ? [globalPreset: string, userId: string] :
    Method extends PluginSetManuallyApplyProfilesMethod ? [useManual: boolean] :
    Method extends PluginGetEELParamsAndDescMethod ? [path: string, profileId: string] :
    Method extends PluginSetEELParamMethod ? [paramName: string, value: number] :
    Method extends PluginSetVdcDbSelectionMethod ? [vdcId: string, presetName: string] :
    Method extends PluginSelectEqProfileMethod | PluginDeleteEqProfileMethod | PluginGetEqProfileScriptMethod ? [name: string] :
    Method extends PluginSaveEqProfileMethod ? [name: string, script: string, preamp?: { preamp: number; left_offset: number }] :
    never;

export type PluginMethodResponse<Method extends PluginMethod> =
    Method extends PluginInitUserMethod ? PluginSettings :
    Method extends PluginGetStaticDataMethod ? Static :
    Method extends PluginStartJDSPMethod ? boolean :
    Method extends PluginKillJDSPMethod | PluginRelinkPW | PluginSetSettingMethod | PluginSetAppWatchMethod | PluginSetManuallyApplyProfilesMethod | PluginFlatpakRepairMethod | PluginSetVdcDbSelectionMethod ? undefined :
    Method extends PluginSetEELParamMethod | PluginResetEELParamsMethod ? { path: string } :
    Method extends PluginInitProfilesMethod ? { manualPreset: string, allPresets: string, watchedGames: { [appId: string]: boolean }, manuallyApply: boolean } :
    Method extends PluginGetEELParamsAndDescMethod ? EELData :
    Method extends PluginGetVdcDbSelectionsMethod ? { [presetName: string]: string } :
    Method extends PluginUpdateDeckSPBuildMethod ? { updated: boolean, version: string, restart_required: boolean } :
    Method extends PluginCheckDeckSPUpdateMethod ? { channel: 'stable' | 'testing', current_version: string, latest_version: string, update_available: boolean, reinstall_available: boolean, release_url: string } :
    Method extends PluginGetEqScriptDiagnosticsMethod ? { build_id: string, plugin_dir: string, source: { path: string, exists: boolean, size?: number, modified?: string, sha256?: string, error?: string }, destination: { path: string, exists: boolean, size?: number, modified?: string, sha256?: string, error?: string }, same_content: boolean, status: string, liveprog_file: string | null, liveprog_enable: string | null, liveprog_file_error: string | null, liveprog_enable_error: string | null } :
    Method extends PluginGetEqProfilesMethod ? { profiles: { name: string, built_in: boolean }[], active: string } :
    Method extends PluginGetEqProfileScriptMethod ? { name: string, script: string } :
    Method extends PluginSelectEqProfileMethod ? { name: string, path: string } :
    Method extends PluginSaveEqProfileMethod ? { name: string, saved: boolean } :
    Method extends PluginDeleteEqProfileMethod ? { name: string, deleted: boolean, active: boolean } :
    never;

interface PluginMethodError {
    error: string;
}

export type JDSPSetMethod = 'set_jdsp_param';
export type JDSPSetMultipleMethod = 'set_jdsp_params';
export type JDSPGetAllMethod = 'get_all_jdsp_param';
export type JDSPSetDefaultsMethod = 'set_jdsp_defaults';
export type JDSPCreateDefaultPresetMethod = 'create_default_jdsp_preset';
export type JDSPNewPresetMethod = 'new_jdsp_preset';
export type JDSPDeletePresetMethod = 'delete_jdsp_preset';
export type JDSPSetProfileMethod = 'set_profile';

export type JDSPMethod =
    JDSPSetMethod |
    JDSPSetMultipleMethod |
    JDSPGetAllMethod |
    JDSPSetDefaultsMethod |
    JDSPCreateDefaultPresetMethod |
    JDSPNewPresetMethod |
    JDSPDeletePresetMethod |
    JDSPSetProfileMethod;

export type ParamSendValueType<Param extends DSPParameter> =
    Param extends DSPParameterCompResponse | DSPParameterEQParameters ?
    string :
    DSPParameterType<Param>;

export type JDSPMethodArgs<Method extends JDSPMethod, Param extends DSPParameter = never> =
    Method extends JDSPSetMethod ? [parameter: Param, value: ParamSendValueType<Param>] :
    Method extends JDSPSetMultipleMethod ? [[DSPParameter, ParamSendValueType<DSPParameter>][]] :
    Method extends JDSPGetAllMethod ? [] :
    Method extends JDSPCreateDefaultPresetMethod | JDSPSetDefaultsMethod ? [defaultPreset: string] :
    Method extends JDSPNewPresetMethod ? [presetName: string, fromPresetName?: string] :
    Method extends JDSPDeletePresetMethod ? [presetName: string] :
    Method extends JDSPSetProfileMethod ? [presetName: string, isManual: boolean] :
    never;

export interface JDSPResponse {
    jdsp_result?: string;
    jdsp_error?: string;
}

export class Backend {
    private static async callPlugin<Method extends PluginMethod>(method: Method, ...args: PluginMethodArgs<Method>) {
        const response = await call<PluginMethodArgs<Method>, PluginMethodResponse<Method> | PluginMethodError>(method, ...args);
        if ((response as PluginMethodError)?.error !== undefined) throw new Error(`Backend error: ${(response as PluginMethodError).error}`);
        return response as PluginMethodResponse<Method>;
    }

    private static async callJDSP<Method extends JDSPMethod, Param extends DSPParameter>(method: Method, ...args: JDSPMethodArgs<Method, Param>) {
        const response = await call<JDSPMethodArgs<Method, Param>, JDSPResponse>(method, ...args);
        if (response.jdsp_error !== undefined) throw new Error(`JDSP error: ${response.jdsp_error}`);
        else return response.jdsp_result!;
    }

    //jdsp specific calls
    static async setDsp<Param extends DSPParameter>(parameter: Param, value: DSPParameterType<Param>) {
        return await this.callJDSP('set_jdsp_param', parameter, formatDspValue(parameter, value));
    }
    static async setMultipleDsp<Params extends DSPParameter[]>(...parameters: { [K in keyof Params]: [Params[K], DSPParameterType<Params[K]>] }) {
        const params = parameters.map(([param, value]) => [param, formatDspValue(param, value)] as [DSPParameter, ParamSendValueType<DSPParameter>]);
        return await this.callJDSP('set_jdsp_params', params);
    }
    static async getDspAll() {
        return parseJDSPAll(await this.callJDSP('get_all_jdsp_param'));
    }
    static async setDspDefaults(defaultPreset: string) {
        return parseJDSPAll(await this.callJDSP('set_jdsp_defaults', defaultPreset));
    }
    static async createDefaultPreset(defaultName: string) {
        return await this.callJDSP('create_default_jdsp_preset', defaultName);
    }
    static async newPreset(presetName: string, fromPresetName?: string) {
        return await this.callJDSP('new_jdsp_preset', presetName, fromPresetName);
    }
    static async deletePreset(presetName: string) {
        return await this.callJDSP('delete_jdsp_preset', presetName);
    }
    static async setProfile(presetName: string, isManual: boolean) {
        return parseJDSPAll(await this.callJDSP('set_profile', presetName, isManual));
    }


    //general plugin calls
    static async startJDSP() {
        return await this.callPlugin('start_jdsp');
    }
    static async killJDSP() {
        return await this.callPlugin('kill_jdsp');
    }
    static async relinkPW() {
        return await this.callPlugin('force_pw_relink');
    }
    static async initUser(userId: string, accountName: string, personaName: string) {
        return await this.callPlugin('init_user', userId, accountName, personaName);
    }
    static async setPluginSettings(settings: Partial<PluginSettings>) {
        return await this.callPlugin('set_settings', settings);
    }
    static async flatpakRepair() {
        return await this.callPlugin('flatpak_repair');
    }
    static async setAppWatch(appId: string, watch: boolean) {
        return await this.callPlugin('set_app_watch', appId, watch);
    }
    static async initProfiles(globalPreset: string, userId: string) {
        return await this.callPlugin('init_profiles', globalPreset, userId);
    }
    static async setManuallyApplyProfiles(useManual: boolean) {
        return await this.callPlugin('set_manually_apply_profiles', useManual);
    }
    static async getEELParamsAndDesc(path: string, profileId: string) {
        return await this.callPlugin('get_eel_params_and_desc', path, profileId);
    }
    static async setEELParam(paramName: string, value: number) {
        return await this.callPlugin('set_eel_param', paramName, value);
    }
    static async resetEELParams() {
        return await this.callPlugin('reset_eel_params');
    }
    static async checkDeckSPUpdate(channel: 'stable' | 'testing') {
        return await this.callPlugin('check_decksp_update', channel);
    }
    static async updateDeckSPBuild(channel: 'stable' | 'testing', forceReinstall = false) {
        return await this.callPlugin('update_decksp_build', channel, forceReinstall);
    }
    static async getEqProfiles() {\n        return await this.callPlugin('get_eq_profiles');\n    }\n    static async getEqProfileScript(name: string) {\n        return await this.callPlugin('get_eq_profile_script', name);\n    }\n    static async selectEqProfile(name: string) {\n        return await this.callPlugin('select_eq_profile', name);\n    }\n    static async saveEqProfile(name: string, script: string, preamp?: { preamp: number; left_offset: number }) {
        return await this.callPlugin('save_eq_profile', name, script, preamp);
    }
    static async deleteEqProfile(name: string) {\n        return await this.callPlugin('delete_eq_profile', name);\n    }\n    static async getEqScriptDiagnostics() {
        return await this.callPlugin('get_eq_script_diagnostics');
    }
    static async getStaticData() {
        return await this.callPlugin('get_static_data');
    }
    static async getVdcDbSelections() {
        return await this.callPlugin('get_vdc_db_selections');
    }
    static async setVdcDbSelection(vdcId: string, presetName: string) {
        return await this.callPlugin('set_vdc_db_selection', vdcId, presetName);
    }
}