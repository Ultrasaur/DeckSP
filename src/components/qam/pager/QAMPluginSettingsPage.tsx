import { FC, useState } from 'react';
import { ProfileSettings } from '../../profile/ProfileSettings';
import { FixFlatpak } from '../../other/FixFlatpak';
import { QAMPage } from './QAMPage';
import { usePluginStateContext } from '../../../hooks/contextHooks';
import { ButtonItem, Field, Focusable, Navigation, PanelSection, PanelSectionRow } from '@decky/ui';
import { QAMHiglightable } from '../QAMHiglightable';
import { FaCircleExclamation, FaCircleInfo } from 'react-icons/fa6';
import { infoRoute } from '../../../defines/constants';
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
            const message = [
                `Build: ${result.build_id}`,
                `Script files: ${result.status}`,
                `JamesDSP file: ${result.liveprog_file || result.liveprog_file_error || 'not reported'}`,
                `Liveprog enabled: ${result.liveprog_enable ?? result.liveprog_enable_error ?? 'not reported'}`
            ].join('\\n');
            toast('DeckSP EQ diagnostics', message, 10000);
        } catch (error: any) {
            toast('EQ diagnostics failed', error?.message ?? String(error), 10000);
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
                toast('DeckSP updater', `Testing build ${result.version} installed. Restart Steam Deck or Decky Loader to load the update.`, 10000);
            } else {
                toast('DeckSP updater', 'The update could not be installed.', 8000);
            }
        } catch (error: any) {
            const detail = String(error?.message ?? error ?? '');
            const stage = detail.match(/while ([^:]+):/i)?.[1] ?? '';
            const shortStage = stage.includes('copying') ? 'file copy'
                : stage.includes('backup') ? 'backup'
                : stage.includes('downloading') ? 'download'
                : stage.includes('validating') ? 'archive check'
                : stage.includes('GitHub') || stage.includes('release') ? 'release check'
                : 'installation';
            toast('DeckSP update failed', `Failed during ${shortStage}. Details were saved to the DeckSP log.`, 8000);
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
                        label='Testing build: eq-diagnostics-v1-2026-11-29'
                        description='Build marker for confirming which DeckSP testing build is running.'
                    />
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem
                        description={isCheckingEqScript
                            ? 'Checking the bundled and installed EEL script...'
                            : 'Checks the plugin folder, JamesDSP liveprog file and whether their contents match. Does not restart audio.'}
                        layout='below'
                        onClick={checkEqScript}
                    >
                        {isCheckingEqScript ? 'Checking EQ script...' : 'Check EQ script installation'}
                    </ButtonItem>
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem
                        description={isUpdating
                            ? 'Downloading and installing the latest testing build...'
                            : 'Downloads and installs the latest build from this fork. Restart Steam Deck or Decky Loader afterwards.'}
                        layout='below'
                        onClick={installTestingUpdate}
                    >
                        {isUpdating ? 'Updating DeckSP...' : 'Install latest DeckSP testing update'}
                    </ButtonItem>
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem description='Try this if there is no audio' layout='below' onClick={() => PluginManager.restartPipeline()}>
                        Restart Audio Pipeline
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
                        <Focusable key={index} style={{ margin: '3px 8px', fontSize: '12px', whiteSpace: 'pre-wrap' }} onActivate={() => { }}>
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
                            Auto Restart Pipeline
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
                description='Automatically restart audio pipeline when selected devices become the active device'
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