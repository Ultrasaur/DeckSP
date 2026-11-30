import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ButtonItem, Dropdown, Field, PanelSection, PanelSectionRow, SingleDropdownOption, TextField, showModal } from '@decky/ui';
import { Backend } from '../../../controllers/Backend';
import { useDspSettingsContext, useEELDataContext, useEELTriggerContext } from '../../../hooks/contextHooks';
import { EQProfile, EQProfilesData } from '../../../types/types';
import { ParameterToggle } from '../../dspParamControls/base/ParameterToggle';
import { ThrottledWaitSlider } from '../../waitable/WaitSlider';
import { QAMPage } from './QAMPage';
import { DestructiveModal } from '../../generic/DestructiveModal';
import { toast } from '../../../lib/utils';

type FilterChannel = 'L' | 'R';
type FilterType = 'peaking' | 'lowpass' | 'highpass' | 'lowshelf' | 'highshelf';
type EQFilter = {
    id: number;
    channel: FilterChannel;
    type: FilterType;
    frequency: number;
    gain: number;
    q: number;
};
type EQProfileData = {
    preamp: number;
    left_offset: number;
    filters: EQFilter[];
};

const FILTER_TYPES: { label: string; data: FilterType }[] = [
    { label: 'Peaking', data: 'peaking' },
    { label: 'Low-pass', data: 'lowpass' },
    { label: 'High-pass', data: 'highpass' },
    { label: 'Low shelf', data: 'lowshelf' },
    { label: 'High shelf', data: 'highshelf' },
];
const CHANNELS = [{ label: 'Left', data: 'L' }, { label: 'Right', data: 'R' }];

function parseProfileData(script: string): EQProfileData | undefined {
    const match = script.match(/^\/\/ DECKSP_EQ_DATA: (.+)$/m);
    if (!match) return undefined;
    try {
        const parsed = JSON.parse(match[1]);
        if (!Array.isArray(parsed.filters)) return undefined;
        return {
            preamp: Number(parsed.preamp) || 0,
            left_offset: Number(parsed.left_offset) || 0,
            filters: parsed.filters.map((filter: any, index: number) => ({
                id: Number(filter.id) || index + 1,
                channel: filter.channel === 'R' ? 'R' : 'L',
                type: FILTER_TYPES.some(item => item.data === filter.type) ? filter.type : 'peaking',
                frequency: Math.min(20000, Math.max(20, Number(filter.frequency) || 1000)),
                gain: Math.min(24, Math.max(-24, Number(filter.gain) || 0)),
                q: Math.min(10, Math.max(0.1, Number(filter.q) || 0.707)),
            }))
        };
    } catch {
        return undefined;
    }
}

function generateEELScript(profileName: string, data: EQProfileData): string {
    const lines: string[] = [
        '// DeckSP generated parametric stereo EQ',
        `desc: ${profileName.replace(/[\r\n]/g, ' ')}`,
        'author: DeckSP EQ Editor',
        `// DECKSP_EQ_DATA: ${JSON.stringify(data)}`,
        '',
        `preamp:${data.preamp}<-12,12,0.1>Global preamp (dB)`,
        `left_offset:${data.left_offset}<-12,12,0.1>Additional left preamp (dB)`,
        '',
        '@init',
        `preamp = ${data.preamp};`,
        `left_offset = ${data.left_offset};`,
        ''
    ];

    const sampleLines: string[] = [];
    (['L', 'R'] as FilterChannel[]).forEach(channel => {
        const channelFilters = data.filters.filter(filter => filter.channel === channel);
        channelFilters.forEach((filter, index) => {
            const n = String(index + 1).padStart(2, '0');
            const p = channel.toLowerCase() + n;
            const freq = Math.min(20000, Math.max(20, filter.frequency));
            const gain = Math.min(24, Math.max(-24, filter.gain));
            const q = Math.min(10, Math.max(0.1, filter.q));
            lines.push(
                `// ${channel} ${filter.type} filter ${index + 1}`,
                `${p}f = ${freq};`,
                `${p}f > srate * 0.49 ? ${p}f = srate * 0.49;`,
                `${p}q = ${q};`,
                `${p}A = 10 ^ (${gain} / 40);`,
                `${p}w = 2 * $pi * ${p}f / srate;`,
                `${p}c = cos(${p}w);`,
                `${p}s = sin(${p}w);`,
                `${p}alpha = ${p}s / (2 * ${p}q);`
            );
            if (filter.type === 'peaking') {
                lines.push(
                    `${p}a0 = 1 + ${p}alpha / ${p}A;`,
                    `${p}b0 = (1 + ${p}alpha * ${p}A) / ${p}a0;`,
                    `${p}b1 = (-2 * ${p}c) / ${p}a0;`,
                    `${p}b2 = (1 - ${p}alpha * ${p}A) / ${p}a0;`,
                    `${p}a1 = (-2 * ${p}c) / ${p}a0;`,
                    `${p}a2 = (1 - ${p}alpha / ${p}A) / ${p}a0;`
                );
            } else if (filter.type === 'lowpass') {
                lines.push(
                    `${p}a0 = 1 + ${p}alpha;`,
                    `${p}b0 = ((1 - ${p}c) / 2) / ${p}a0;`,
                    `${p}b1 = (1 - ${p}c) / ${p}a0;`,
                    `${p}b2 = ((1 - ${p}c) / 2) / ${p}a0;`,
                    `${p}a1 = (-2 * ${p}c) / ${p}a0;`,
                    `${p}a2 = (1 - ${p}alpha) / ${p}a0;`
                );
            } else if (filter.type === 'highpass') {
                lines.push(
                    `${p}a0 = 1 + ${p}alpha;`,
                    `${p}b0 = ((1 + ${p}c) / 2) / ${p}a0;`,
                    `${p}b1 = (-(1 + ${p}c)) / ${p}a0;`,
                    `${p}b2 = ((1 + ${p}c) / 2) / ${p}a0;`,
                    `${p}a1 = (-2 * ${p}c) / ${p}a0;`,
                    `${p}a2 = (1 - ${p}alpha) / ${p}a0;`
                );
            } else {
                lines.push(
                    `${p}sqrtA = sqrt(${p}A);`,
                    `${p}beta = 2 * ${p}sqrtA * ${p}alpha;`
                );
                if (filter.type === 'lowshelf') {
                    lines.push(
                        `${p}a0 = (${p}A + 1) + (${p}A - 1) * ${p}c + ${p}beta;`,
                        `${p}b0 = ${p}A * ((${p}A + 1) - (${p}A - 1) * ${p}c + ${p}beta) / ${p}a0;`,
                        `${p}b1 = 2 * ${p}A * ((${p}A - 1) - (${p}A + 1) * ${p}c) / ${p}a0;`,
                        `${p}b2 = ${p}A * ((${p}A + 1) - (${p}A - 1) * ${p}c - ${p}beta) / ${p}a0;`,
                        `${p}a1 = -2 * ((${p}A - 1) + (${p}A + 1) * ${p}c) / ${p}a0;`,
                        `${p}a2 = ((${p}A + 1) + (${p}A - 1) * ${p}c - ${p}beta) / ${p}a0;`
                    );
                } else {
                    lines.push(
                        `${p}a0 = (${p}A + 1) - (${p}A - 1) * ${p}c + ${p}beta;`,
                        `${p}b0 = ${p}A * ((${p}A + 1) + (${p}A - 1) * ${p}c + ${p}beta) / ${p}a0;`,
                        `${p}b1 = -2 * ${p}A * ((${p}A - 1) + (${p}A + 1) * ${p}c) / ${p}a0;`,
                        `${p}b2 = ${p}A * ((${p}A + 1) + (${p}A - 1) * ${p}c - ${p}beta) / ${p}a0;`,
                        `${p}a1 = 2 * ((${p}A - 1) - (${p}A + 1) * ${p}c) / ${p}a0;`,
                        `${p}a2 = ((${p}A + 1) - (${p}A - 1) * ${p}c - ${p}beta) / ${p}a0;`
                    );
                }
            }
            lines.push(
                `${p}x1 = 0; ${p}x2 = 0; ${p}y1 = 0; ${p}y2 = 0;`,
                ''
            );
            const input = channel === 'L' ? 'spl0' : 'spl1';
            const output = `${p}out`;
            sampleLines.push(
                `${output} = ${p}b0 * ${input} + ${p}b1 * ${p}x1 + ${p}b2 * ${p}x2 - ${p}a1 * ${p}y1 - ${p}a2 * ${p}y2;`,
                `${p}x2 = ${p}x1; ${p}x1 = ${input};`,
                `${p}y2 = ${p}y1; ${p}y1 = ${output};`,
                `${input} = ${output};`
            );
        });
    });

    lines.push('@sample');
    lines.push(...sampleLines);
    lines.push(
        'spl0 = spl0 * 10 ^ ((preamp + left_offset) / 20);',
        'spl1 = spl1 * 10 ^ (preamp / 20);',
        ''
    );
    return lines.join('\n');
}

const emptyProfileData = (): EQProfileData => ({ preamp: 0, left_offset: 0, filters: [] });

type EQNumberFieldProps = {
    value: number;
    min: number;
    max: number;
    onCommit: (value: number) => void;
};

// Keep the text being edited locally. Committing every keystroke makes Steam's
// Game Mode text field lose its editable intermediate value during React updates.
const EQNumberField: FC<EQNumberFieldProps> = ({ value, min, max, onCommit }) => {
    const [draft, setDraft] = useState(String(value));
    const editing = useRef(false);

    // Do not replace the in-progress text when the parent refreshes EQ data.
    useEffect(() => {
        if (!editing.current) setDraft(String(value));
    }, [value]);

    const commit = () => {
        editing.current = false;
        const parsed = draft.trim() === '' ? Number.NaN : Number(draft);
        if (!Number.isFinite(parsed)) {
            setDraft(String(value));
            return;
        }

        const next = Math.min(max, Math.max(min, parsed));
        setDraft(String(next));
        onCommit(next);
    };

    return (
        <TextField
            value={draft}
            onFocus={() => { editing.current = true; }}
            onChange={event => setDraft(event.target.value)}
            onBlur={commit}
        />
    );
};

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
                <PanelSectionRow><ParameterToggle parameter='liveprog_enable' /></PanelSectionRow>
                <PanelSectionRow>
                    <Field label='EQ profile' childrenLayout='below'>
                        <Dropdown rgOptions={options} selectedOption={profiles?.active} onChange={selectProfile} disabled={busy || !profiles} />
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
            </PanelSection>
        </QAMPage>
    );
};

export const QAMEQEditorPage: FC = () => {
    const [profiles, setProfiles] = useState<EQProfile[]>([]);
    const [activeProfile, setActiveProfile] = useState('Default');
    const [selected, setSelected] = useState('Default');
    const [name, setName] = useState('');
    const [profileData, setProfileData] = useState<EQProfileData>(emptyProfileData());
    const [editable, setEditable] = useState(true);
    const [isCreating, setIsCreating] = useState(false);
    const [busy, setBusy] = useState(false);
    const { setData: triggerEelReload } = useEELTriggerContext();
    const { data: dspSettings, setData: setDspSettings } = useDspSettingsContext();
    const { data: eelData } = useEELDataContext();

    const refresh = useCallback(async () => {
        const result = await Backend.getEqProfiles();
        setProfiles(result.profiles);
        setActiveProfile(result.active);
        return result;
    }, []);

    const load = useCallback(async (profileName: string) => {
        setBusy(true);
        try {
            const result = await Backend.getEqProfileScript(profileName);
            const parsed = parseProfileData(result.script);
            setProfileData(parsed ?? emptyProfileData());
            setEditable(parsed !== undefined);
            if (parsed === undefined) toast('Legacy EQ profile', 'This script has no filter metadata yet');
            setSelected(profileName);
            setName(profileName === 'Default' ? '' : profileName);
            setIsCreating(false);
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

    const updateFilter = (id: number, patch: Partial<EQFilter>) => {
        setProfileData(current => ({
            ...current,
            filters: current.filters.map(filter => filter.id === id ? { ...filter, ...patch } : filter)
        }));
    };

    const addFilter = () => {
        setProfileData(current => ({
            ...current,
            filters: [...current.filters, {
                id: Math.max(0, ...current.filters.map(filter => filter.id)) + 1,
                channel: 'L', type: 'peaking', frequency: 1000, gain: 0, q: 0.707
            }]
        }));
    };

    const removeFilter = (id: number) => {
        setProfileData(current => ({ ...current, filters: current.filters.filter(filter => filter.id !== id) }));
    };

    const createProfile = () => {
        // Start from the currently displayed EQ curve, so a new profile can be
        // created as a copy and then adjusted without modifying the source.
        setName('');
        setIsCreating(true);
        setEditable(true);
    };

    const save = async () => {
        const targetName = isCreating ? name.trim() : (name.trim() || selected);
        if (!targetName || targetName === 'Default') {
            toast('EQ profile', 'Enter a profile name');
            return;
        }
        if (!editable) {
            toast('EQ editor', 'This legacy script cannot be converted safely');
            return;
        }
        if (profiles.some(profile => profile.name === targetName) && (isCreating || targetName !== selected)) {
            toast('EQ profile', 'A profile with this name already exists');
            return;
        }
        const currentPreamp = selected === activeProfile ? eelData?.parameters.find(parameter => parameter.variable_name === 'preamp')?.current_value : undefined;
        const currentLeftOffset = selected === activeProfile ? eelData?.parameters.find(parameter => parameter.variable_name === 'left_offset')?.current_value : undefined;
        const dataToSave = {
            ...profileData,
            preamp: currentPreamp ?? profileData.preamp,
            left_offset: currentLeftOffset ?? profileData.left_offset
        };
        const script = generateEELScript(targetName, dataToSave);
        setBusy(true);
        try {
            await Backend.saveEqProfile(targetName, script);
            const selectedResult = await Backend.selectEqProfile(targetName);
            if (dspSettings) setDspSettings?.({ ...dspSettings, liveprog_file: selectedResult.path });
            triggerEelReload?.({});
            const refreshed = await refresh();
            setActiveProfile(refreshed.active);
            setSelected(targetName);
            setName(targetName);
            setIsCreating(false);
            setProfileData(dataToSave);
            setEditable(true);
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

    const selectedProfile = profiles.find(profile => profile.name === selected);
    const counts = `L: ${profileData.filters.filter(filter => filter.channel === 'L').length}   R: ${profileData.filters.filter(filter => filter.channel === 'R').length}`;

    return (
        <QAMPage dataProvider='dsp'>
            <PanelSection title='Create / edit EQ'>
                <PanelSectionRow>
                    <Field label='Profile to edit' childrenLayout='below'>
                        <Dropdown rgOptions={options} selectedOption={selected} onChange={option => load(String(option.data))} disabled={busy} />
                    </Field>
                </PanelSectionRow>
                <PanelSectionRow>
                    <Field label='Profile name' childrenLayout='below'>
                        <TextField value={name} onChange={event => setName(event.target.value)} placeholder='New profile name' />
                    </Field>
                </PanelSectionRow>
                <PanelSectionRow><Field description={`${profileData.filters.length} filters total — ${counts}`} /></PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem layout='below' disabled={busy} onClick={createProfile}>Create profile</ButtonItem>
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem layout='below' disabled={busy || !editable} onClick={save}>Save profile</ButtonItem>
                </PanelSectionRow>
                <PanelSectionRow>
                    <ButtonItem layout='below' disabled={busy || isCreating || selected === 'Default' || selectedProfile?.built_in} onClick={deleteSelected}>Delete profile</ButtonItem>
                </PanelSectionRow>
                {profileData.filters.map((filter, index) => (
                    <PanelSection key={filter.id}>
                        <PanelSectionRow>
                            <Field label={`Filter ${index + 1}`} childrenLayout='below'>
                                <Dropdown
                                    rgOptions={CHANNELS}
                                    selectedOption={filter.channel}
                                    onChange={option => updateFilter(filter.id, { channel: option.data as FilterChannel })}
                                />
                                <Dropdown
                                    rgOptions={FILTER_TYPES}
                                    selectedOption={filter.type}
                                    onChange={option => updateFilter(filter.id, { type: option.data as FilterType })}
                                />
                            </Field>
                        </PanelSectionRow>
                        <PanelSectionRow>
                            <Field label='Frequency (Hz)' childrenLayout='below'>
                                <EQNumberField value={filter.frequency} min={20} max={20000} onCommit={value => updateFilter(filter.id, { frequency: value })} />
                            </Field>
                        </PanelSectionRow>
                        <PanelSectionRow>
                            <Field label='Gain (dB)' childrenLayout='below'>
                                <EQNumberField value={filter.gain} min={-24} max={24} onCommit={value => updateFilter(filter.id, { gain: value })} />
                            </Field>
                        </PanelSectionRow>
                        <PanelSectionRow>
                            <Field label='Q factor' childrenLayout='below'>
                                <EQNumberField value={filter.q} min={0.1} max={10} onCommit={value => updateFilter(filter.id, { q: value })} />
                            </Field>
                        </PanelSectionRow>
                        <PanelSectionRow>
                            <ButtonItem layout='below' onClick={() => removeFilter(filter.id)}>Remove filter</ButtonItem>
                        </PanelSectionRow>
                    </PanelSection>
                ))}
                <PanelSectionRow><ButtonItem layout='below' disabled={busy || !editable} onClick={addFilter}>Add filter</ButtonItem></PanelSectionRow>
            </PanelSection>
        </QAMPage>
    );
};
