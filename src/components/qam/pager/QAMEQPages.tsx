import { FC, useCallback, useEffect, useMemo, useState } from 'react';
import { ButtonItem, Dropdown, Field, PanelSection, PanelSectionRow, SingleDropdownOption, TextField, showModal } from '@decky/ui';
import { Backend } from '../../../controllers/Backend';
import { useDspSettingsContext, useEELDataContext, useEELTriggerContext } from '../../../hooks/contextHooks';
import { EQProfile, EQProfilesData } from '../../../types/types';
import { ParameterToggle } from '../../dspParamControls/base/ParameterToggle';
import { ThrottledWaitSlider } from '../../waitable/WaitSlider';
import { QAMPage } from './QAMPage';
import { DestructiveModal } from '../../generic/DestructiveModal';
import { toast } from '../../../lib/utils';

export const QAMEQHomePage: FC = () => {
    const { data: settings, setData: setSettings } = useDspSettingsContext();
    const { data: eelData, setData: setEelData, ready } = useEELDataContext();
    const [profiles, setProfiles] = useState<EQProfilesData>();
    const [busy, setBusy] = useState(false);

    const refresh = useCallback(async () => {
        const result = await Backend.getEqProfiles();
        setProfiles(result);
    }, []);

    useEffect(() => { refresh().catch(error => toast('EQ profiles', String(error))); }, [refresh]);

    const options = useMemo(() => (profiles?.profiles ?? []).map(profile => ({
        label: profile.name,
        data: profile.name
    })), [profiles]);

    const selectProfile = async (option: SingleDropdownOption) => {
        const name = String(option.data);
        setBusy(true);
        try {
            const result = await Backend.selectEqProfile(name);
            if (settings) setSettings?.({ ...settings, liveprog_file: result.path });
            setProfiles(current => current ? { ...current, active: name } : current);
            toast('EQ profile', name);
        } catch (error) {
            toast('EQ profile error', String(error).slice(0, 100));
        } finally {
            setBusy(false);
        }
    };

    const updateParameter = (name: string, value: number) => {
        if (!eelData || !setEelData) return;
        const updated = eelData.parameters.map(parameter =>
            parameter.variable_name === name ? { ...parameter, current_value: value } : parameter
        );
        setEelData({ ...eelData, parameters: updated });
        Backend.setEELParam(name, value).catch(error => toast('EQ parameter error', String(error).slice(0, 100)));
    };

    return (
        <QAMPage dataProvider='dsp'>
            <PanelSection title='Equalizer'>
                <PanelSectionRow>
                    <ParameterToggle parameter='liveprog_enable' />
                </PanelSectionRow>
                <PanelSectionRow>
                    <Field label='EQ profile' childrenLayout='below'>
                        <Dropdown
                            rgOptions={options}
                            selectedOption={profiles?.active}
                            onChange={selectProfile}
                            disabled={busy || !profiles}
                        />
                    </Field>
                </PanelSectionRow>
                {ready && eelData?.parameters
                    .filter(parameter => parameter.variable_name === 'preamp' || parameter.variable_name === 'left_offset')
                    .map(parameter => (
                        <PanelSectionRow key={parameter.variable_name}>
                            <ThrottledWaitSlider
                                label={`${parameter.description}: ${parameter.current_value.toFixed(1)} dB`}
                                value={parameter.current_value}
                                min={parameter.min}
                                max={parameter.max}
                                step={parameter.step}
                                showValue={false}
                                onChange={value => updateParameter(parameter.variable_name, value)}
                                bottomSeparator='none'
                            />
                        </PanelSectionRow>
                    ))}
                <PanelSectionRow>
                    <Field description='Create, edit and remove your EQ profiles on the next page.' />
                </PanelSectionRow>
            </PanelSection>
        </QAMPage>
    );
};

export const QAMEQEditorPage: FC = () => {
    const [profiles, setProfiles] = useState<EQProfile[]>([]);
    const [selected, setSelected] = useState('Default');
    const [name, setName] = useState('');
    const [script, setScript] = useState('');
    const [busy, setBusy] = useState(false);
    const { setData: triggerEelReload } = useEELTriggerContext();
    const { data: dspSettings, setData: setDspSettings } = useDspSettingsContext();

    const refresh = useCallback(async () => {
        const result = await Backend.getEqProfiles();
        setProfiles(result.profiles);
        setSelected(current => result.profiles.some(profile => profile.name === current) ? current : result.active);
        return result;
    }, []);

    const load = useCallback(async (profileName: string) => {
        setBusy(true);
        try {
            const result = await Backend.getEqProfileScript(profileName);
            setScript(result.script);
            setSelected(profileName);
            setName(profileName === 'Default' ? '' : profileName);
        } catch (error) {
            toast('Could not load EQ', String(error).slice(0, 100));
        } finally {
            setBusy(false);
        }
    }, []);

    useEffect(() => {
        refresh().then(result => load(result.active)).catch(error => toast('EQ profiles', String(error)));
    }, [refresh, load]);

    const options = useMemo(() => profiles.map(profile => ({ label: profile.name, data: profile.name })), [profiles]);

    const save = async () => {
        const targetName = name.trim() || selected;
        if (!targetName || targetName === 'Default') {
            toast('EQ profile', 'Choose a user profile name');
            return;
        }
        setBusy(true);
        try {
            await Backend.saveEqProfile(targetName, script);
            triggerEelReload?.({});
            await refresh();
            setSelected(targetName);
            setName(targetName);
            toast('EQ profile', 'Saved');
        } catch (error) {
            toast('EQ save failed', String(error).slice(0, 100));
        } finally {
            setBusy(false);
        }
    };

    const deleteSelected = () => {
        if (selected === 'Default') return;
        showModal(
            <DestructiveModal
                strTitle={`Delete ${selected}?`}
                strDescription='This EQ profile will be permanently deleted.'
                onOK={async () => {
                    setBusy(true);
                    try {
                        const deleted = await Backend.deleteEqProfile(selected);
                        if (deleted.active) {
                            const fallback = await Backend.selectEqProfile('Default');
                            if (dspSettings) setDspSettings?.({ ...dspSettings, liveprog_file: fallback.path });
                        }
                        await refresh();
                        await load('Default');
                        toast('EQ profile', 'Deleted');
                    } catch (error) {
                        toast('Delete failed', String(error).slice(0, 100));
                    } finally {
                        setBusy(false);
                    }
                }}
            />
        );
    };

    return (
        <QAMPage dataProvider='dsp'>
            <PanelSection title='Create / edit EQ'>
                <PanelSectionRow>
                    <Field label='Profile to edit' childrenLayout='below'>
                        <Dropdown
                            rgOptions={options}
                            selectedOption={selected}
                            onChange={option => load(String(option.data))}
                            disabled={busy}
                        />
                    </Field>
                </PanelSectionRow>
                <PanelSectionRow>
                    <Field label='User profile name'>
                        <TextField value={name} onChange={event => setName(event.target.value)} placeholder='New profile name' />
                    </Field>
                </PanelSectionRow>
                <PanelSectionRow>
                    <Field label='EEL script' description='Edit the script source. It must contain @init and @sample.' childrenLayout='below'>
                        <TextField
                            value={script}
                            onChange={event => setScript(event.target.value)}
                            multiline
                            rows={12}
                            resizable
                        />
                    </Field>
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem layout='below' disabled={busy || !script.trim()} onClick={save}>Save profile</ButtonItem>
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem layout='below' disabled={busy || selected === 'Default'} onClick={deleteSelected}>Delete profile</ButtonItem>
                </PanelSectionRow>
            </PanelSection>
        </QAMPage>
    );
};
