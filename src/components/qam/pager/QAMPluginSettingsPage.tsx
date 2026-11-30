import { FC, useState } from 'react';
import { FixFlatpak } from '../../other/FixFlatpak';
import { QAMPage } from './QAMPage';
import { usePluginStateContext } from '../../../hooks/contextHooks';
import { ButtonItem, Field, PanelSection, PanelSectionRow } from '@decky/ui';
import { QAMHiglightable } from '../QAMHiglightable';
import { FaCircleExclamation } from 'react-icons/fa6';
import { PLUGIN_VERSION } from '../../../defines/constants';
import { Backend } from '../../../controllers/Backend';
import { toast } from '../../../lib/utils';
import { PluginManager } from '../../../controllers/PluginManager';
import { WaitToggle } from '../../waitable/WaitToggle';

export const QAMPluginSettingsPage: FC<{}> = () => {
    const { data, setData } = usePluginStateContext();
    const [isUpdating, setIsUpdating] = useState(false);
    const [updateInstalled, setUpdateInstalled] = useState(false);
    const [isCheckingEqScript, setIsCheckingEqScript] = useState(false);
    const updateChannel = data?.settings?.updateChannel ?? 'stable';

    const setDesktopEQ = async (enabled: boolean) => {
        if (!data || !setData) return;
        try {
            await PluginManager.setDesktopModeEnabled(enabled);
            setData({ ...data, settings: { ...data.settings, enableInDesktop: enabled } });
            toast('Desktop Mode EQ', enabled ? 'Enabled' : 'Disabled');
        } catch (error) {
            toast('Desktop Mode EQ', `Could not save: ${String(error).slice(0, 70)}`);
        }
    };

    const changeUpdateChannel = async () => {
        if (!data || !setData || isUpdating) return;
        const nextChannel = updateChannel === 'stable' ? 'testing' : 'stable';
        try {
            const result = await PluginManager.updateSettings({ updateChannel: nextChannel }, true);
            if (result instanceof Error) throw result;
            setData({ ...data, settings: { ...data.settings, updateChannel: nextChannel } });
            toast('Update channel', nextChannel === 'stable' ? 'Stable releases' : 'Testing builds');
        } catch (error) {
            toast('Update channel', `Could not save: ${String(error).slice(0, 70)}`);
        }
    };

    const checkEqScript = async () => {
        if (isCheckingEqScript) return;
        setIsCheckingEqScript(true);
        try {
            const result = await Backend.getEqScriptDiagnostics();
            const enabledValue = String(result.liveprog_enable ?? '').toLowerCase();
            const enabled = ['1', 'true', 'yes', 'enabled'].includes(enabledValue)
                ? 'ON'
                : ['0', 'false', 'no', 'disabled'].includes(enabledValue) ? 'OFF' : '?';
            const fileStatus = result.status === 'ok' ? 'Files OK'
                : result.status === 'content_mismatch' ? 'Files differ'
                : result.status === 'installed_script_missing' ? 'File missing'
                : 'File error';
            toast(`EQ v${result.build_id}`, `${fileStatus} / EQ ${enabled}`, 8000);
        } catch {
            toast(`EQ v${PLUGIN_VERSION} failed`, 'See log', 8000);
        } finally {
            setIsCheckingEqScript(false);
        }
    };

    const installUpdate = async () => {
        if (isUpdating || updateInstalled) return;
        setIsUpdating(true);
        try {
            const result = await Backend.updateDeckSPBuild(updateChannel);
            if (result.updated) {
                setUpdateInstalled(true);
                toast('DeckSP updated', `${updateChannel === 'stable' ? 'Stable release' : 'Testing build'}: ${result.version}. Restart now.`, 8000);
            } else {
                toast('Update failed', 'See log', 8000);
            }
        } catch (error: any) {
            const detail = String(error?.message ?? error ?? '');
            const match = detail.match(/(UPD-\\d{3})\\|([a-z]+)\\|([^|\\n]+)/);
            const diagnostic = match
                ? `${match[1]} ${match[2]}: ${match[3]}`
                : 'UPD-006 update: failed';
            toast(diagnostic.slice(0, 40), '', 8000);
        } finally {
            setIsUpdating(false);
        }
    };

    return (
        <QAMPage dataProvider='plugin' className='main-page'>
            <WarningMessages />
            {!data?.jdspInstall ? <FixFlatpak /> : null}
            <PanelSection title='Audio settings'>
                <PanelSectionRow>
                    <WaitToggle
                        label='Enable EQ in Desktop Mode'
                        checked={data?.settings?.enableInDesktop ?? true}
                        onChange={setDesktopEQ}
                        bottomSeparator='none'
                    />
                </PanelSectionRow>
            </PanelSection>
            <PanelSection title='Update and diagnostics'>
                <PanelSectionRow>
                    <Field label={`DeckSP v${PLUGIN_VERSION}`} description='Plugin version' />
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem
                        description={isCheckingEqScript ? 'Checking EQ files...' : 'Check profile files and EQ status.'}
                        layout='below'
                        onClick={checkEqScript}
                    >
                        {isCheckingEqScript ? 'Checking...' : 'Check EQ'}
                    </ButtonItem>
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem
                        description='Choose stable releases or testing builds.'
                        layout='below'
                        disabled={isUpdating}
                        onClick={changeUpdateChannel}
                    >
                        Update channel: {updateChannel === 'stable' ? 'Stable' : 'Testing'}
                    </ButtonItem>
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem
                        description={updateInstalled ? '' : isUpdating ? 'Installing update...' : `Install latest ${updateChannel} update.`}
                        layout='below'
                        disabled={isUpdating || updateInstalled}
                        onClick={installUpdate}
                    >
                        {updateInstalled ? 'Restart now' : isUpdating ? 'Updating...' : 'Update DeckSP'}
                    </ButtonItem>
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem description='Restart the audio pipeline.' layout='below' onClick={() => PluginManager.restartPipeline()}>
                        Restart audio
                    </ButtonItem>
                </PanelSectionRow>
            </PanelSection>
        </QAMPage>
    );
};

export const WarningMessages: FC = () => {
    return !PluginManager.messages.length ? null : (
        <div style={{ paddingBottom: '10px', margin: '0 15px' }}>
            <h3 style={{ margin: '5px 0' }}>
                <FaCircleExclamation style={{ height: '.8em', marginRight: '5px' }} fill='#ffcd00' />
                Messages
            </h3>
            {PluginManager.messages.map((msg, index) => (
                <QAMHiglightable bottomSeparator='standard' key={index}>
                    <div style={{ margin: '3px 8px', fontSize: '11px', lineHeight: '1.25', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxWidth: '100%', boxSizing: 'border-box' }}>
                        {msg}
                    </div>
                </QAMHiglightable>
            ))}
        </div>
    );
};
