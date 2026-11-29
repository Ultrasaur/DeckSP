import { FC, useState } from 'react';
import { ProfileSettings } from '../../profile/ProfileSettings';
import { FixFlatpak } from '../../other/FixFlatpak';
import { QAMPage } from './QAMPage';
import { usePluginStateContext } from '../../../hooks/contextHooks';
import { ButtonItem, Field, Focusable, Navigation, PanelSection, PanelSectionRow } from '@decky/ui';
import { QAMHiglightable } from '../QAMHiglightable';
import { FaCircleExclamation, FaCircleInfo } from 'react-icons/fa6';
import { infoRoute, PLUGIN_VERSION } from '../../../defines/constants';
import { EnableInDesktopToggle } from '../EnableInDesktopToggle';
import { SocialButton } from '../../generic/SocialButton';
import { SiGithub, SiKofi } from "react-icons/si";
import { ReorderDspPagesButton } from '../../other/ReorderDspPages';
import { useUpdateSetting } from '../../../hooks/useUpdateSetting';
import { DisableProfileToastsToggle } from '../DisableProfileToastsToggle';
import { PluginManager } from '../../../controllers/PluginManager';
import { Backend } from '../../../controllers/Backend';
import { observer } from 'mobx-react-lite';
import { WaitToggle } from '../../waitable/WaitToggle';
import { playUISound, toast } from '../../../lib/utils';
import { TbCaretDownFilled } from "react-icons/tb";

export const QAMPluginSettingsPage: FC<{}> = ({ }) => {
    const { data } = usePluginStateContext();
    const [isUpdating, setIsUpdating] = useState(false);
    const [isCheckingEqScript, setIsCheckingEqScript] = useState(false);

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

    const installTestingUpdate = async () => {
        if (isUpdating) return;
        setIsUpdating(true);
        try {
            const result = await Backend.updateTestingBuild();
            if (result.updated) {
                toast(`DeckSP v${result.version}`, 'Installed. Restart now.', 8000);
            } else {
                toast('Update failed', 'See log', 8000);
            }
        } catch (error: any) {
            const detail = String(error?.message ?? error ?? '');
            const match = detail.match(/(UPD-\d{3})\|([a-z]+)\|([^|\n]+)/);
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
            {!data ? null :
                data.jdspInstall ? <ProfileSettings /> :
                    <FixFlatpak />}
            <PanelSection title='Plugin'>
                {data?.settings.dspPageOrder &&
                    <QAMHiglightable>
                        <ReorderDspPagesButton currentOrder={data.settings.dspPageOrder} onConfirm={useUpdateSetting('dspPageOrder')} />
                    </QAMHiglightable>}
                <PanelSectionRow>
                    <EnableInDesktopToggle />
                </PanelSectionRow>
                <PanelSectionRow>
                    <DisableProfileToastsToggle />
                </PanelSectionRow>
                <PanelSectionRow>
                    <Field
                        label={`DeckSP v${PLUGIN_VERSION}`}
                        description='Plugin version'
                    />
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem
                        description={isCheckingEqScript
                            ? 'Checking EQ files...'
                            : 'Check EQ files and status.'}
                        layout='below'
                        onClick={checkEqScript}
                    >
                        {isCheckingEqScript ? 'Checking...' : 'Check EQ'}
                    </ButtonItem>
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem
                        description={isUpdating
                            ? 'Installing update...'
                            : 'Install test update. Restart now.'}
                        layout='below'
                        onClick={installTestingUpdate}
                    >
                        {isUpdating ? 'Updating...' : 'Update'}
                    </ButtonItem>
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem description='Fix audio output' layout='below' onClick={() => PluginManager.restartPipeline()}>
                        Restart audio
                    </ButtonItem>
                </PanelSectionRow>
                <AutoRestart />
                <QAMHiglightable>
                    <Focusable
                        onActivate={() => Navigation.Navigate(infoRoute)}
                        onOKActionDescription='View Info'
                        style={{ fontSize: '12px', display: 'flex', justifyContent: 'center', gap: '10px' }}
                    >
                        Plugin Info
                        <FaCircleInfo />
                    </Focusable>
                </QAMHiglightable>
                <SocialButton icon={<SiGithub />} url='https://github.com/jessebofill/DeckSP' fontSize='12px' bottomSeparator='none'>
                    Plugin GitHub
                </SocialButton>
                <SocialButton icon={<SiKofi />} url='https://ko-fi.com/jessebofill' fontSize='12px' bottomSeparator='none'>
                    Kofi
                </SocialButton>
            </PanelSection>
        </QAMPage>
    );
};

export const WarningMessages: FC = observer(() => {
    return !PluginManager.messages.length ? null :
        (
            <div style={{ paddingBottom: '10px', margin: '0 15px' }}>
                <h3 style={{ margin: '5px 0' }}>
                    <FaCircleExclamation style={{ height: '.8em', marginRight: '5px' }} fill="#ffcd00" />
                    Messages
                </h3>
                {PluginManager.messages.map((msg, index) => (
                    <QAMHiglightable bottomSeparator='standard'>
                        <Focusable key={index} style={{ margin: '3px 8px', fontSize: '11px', lineHeight: '1.25', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxWidth: '100%', boxSizing: 'border-box' }} onActivate={() => { }}>
                            {msg}
                        </Focusable>
                    </QAMHiglightable>
                ))}
            </div>
        );
});

export const AutoRestart: FC = observer(() => {
    const { data } = usePluginStateContext();
    if (!data) return null;

    const [isOpen, setIsOpen] = useState(false);
    const updateSetting = useUpdateSetting('restartPipelineOnDeviceDetect');
    const onChange = (deviceName: string, checked: boolean) => {
        if (checked) {
            if (!data.settings.restartPipelineOnDeviceDetect.includes(deviceName)) {
                updateSetting([...data.settings.restartPipelineOnDeviceDetect, deviceName]);
            }
        } else {
            if (data.settings.restartPipelineOnDeviceDetect.includes(deviceName)) {
                updateSetting(data.settings.restartPipelineOnDeviceDetect.filter(device => device !== deviceName));
            }
        }
    }

    return (
        <PanelSectionRow >
            <Field
                onActivate={() => {
                    playUISound('/sounds/deck_ui_misc_01.wav');
                    setIsOpen(isOpen => !isOpen);
                }}
                label={
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                        <div>
                            Auto-restart pipeline
                        </div>
                        <div style={{ paddingRight: '10px' }}>
                            <TbCaretDownFilled
                                style={{
                                    transform: !isOpen ? "rotate(90deg)" : "",
                                    transition: "transform 0.2s ease-in-out",
                                }}
                            />
                        </div>
                    </div>
                }
                description='Restart audio when selected device changes.'
            >
            </Field>
            {isOpen && (
                <div style={{ padding: "10px 18px" }}>
                    {PluginManager.detectedAudioDevices.filter(device => device !== 'jamesdsp_sink' && device !== 'auto_null').map(device => (
                        <PanelSectionRow key={device}>
                            <WaitToggle label={device} checked={data.settings.restartPipelineOnDeviceDetect.includes(device)} onChange={checked => onChange(device, checked)} />
                        </PanelSectionRow>
                    ))}
                </div>)}
        </PanelSectionRow>
    );
});