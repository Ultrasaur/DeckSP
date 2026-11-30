import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ButtonItem, Dropdown, Field, Menu, MenuItem, PanelSection, PanelSectionRow, SingleDropdownOption, TextField, showContextMenu, showModal } from '@decky/ui';
import { Backend } from '../../../controllers/Backend';
import { useDspSettingsContext, useEELDataContext, useEELTriggerContext } from '../../../hooks/contextHooks';
import { EQProfile, EQProfilesData } from '../../../types/types';
import { ParameterToggle } from '../../dspParamControls/base/ParameterToggle';
import { ThrottledWaitSlider } from '../../waitable/WaitSlider';
import { QAMPage } from './QAMPage';
import { DestructiveModal } from '../../generic/DestructiveModal';
import { toast } from '../../../lib/utils';
import { eqCreationDraft, useEQCreationDraft } from '../../../lib/eqCreationDraft';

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
        `// DECKSP_EQ_DATA: ${JSON.stringify({ filters: data.filters })}`,
        '',
        'preamp:0<-12,12,0.1>Global preamp (dB)',
        'left_offset:0<-12,12,0.1>Additional left preamp (dB)',
        '',
        '@init',
        'preamp = 0;',
        'left_offset = 0;',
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

const emptyProfileData = (): EQProfileData => ({ filters: [] });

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
    const latest = useRef(String(value));
    const onCommitRef = useRef(onCommit);
    onCommitRef.current = onCommit;

    useEffect(() => {
        if (!editing.current) {
            latest.current = String(value);
            setDraft(String(value));
        }
    }, [value]);

    const commit = () => {
        if (!editing.current) return;
        editing.current = false;
        const parsed = latest.current.trim() === '' ? Number.NaN : Number(latest.current);
        if (!Number.isFinite(parsed)) {
            latest.current = String(value);
            setDraft(String(value));
            return;
        }
        const next = Math.min(max, Math.max(min, parsed));
        latest.current = String(next);
        setDraft(latest.current);
        onCommitRef.current(next);
    };
    const commitRef = useRef(commit);
    commitRef.current = commit;
    useEffect(() => () => { if (editing.current) commitRef.current(); }, []);

    return (
        <TextField
            value={draft}
            onFocus={() => { editing.current = true; }}
            onChange={event => {
                latest.current = event.target.value;
                setDraft(event.target.value);
            }}
            onKeyDown={event => {
                if (event.key === 'Enter' || event.key === 'NumpadEnter') {
                    event.preventDefault();
                    event.currentTarget.blur();
                }
            }}
            onBlur={commit}
        />
    );
};

const EQNameField: FC<{ value: string; onChange: (value: string) => void; placeholder?: string }> = ({ value, onChange, placeholder }) => {
    const [draft, setDraft] = useState(value);
    const editing = useRef(false);
    const latest = useRef(value);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    useEffect(() => {
        if (!editing.current) {
            latest.current = value;
            setDraft(value);
        }
    }, [value]);

    const commit = () => {
        if (!editing.current) return;
        editing.current = false;
        latest.current = draft;
        onChangeRef.current(latest.current);
    };
    const commitRef = useRef(commit);
    commitRef.current = commit;
    useEffect(() => () => { if (editing.current) commitRef.current(); }, []);

    return (
        <TextField
            value={draft}
            placeholder={placeholder}
            onFocus={() => { editing.current = true; }}
            onChange={event => {
                latest.current = event.target.value;
                setDraft(event.target.value);
            }}
            onKeyDown={event => {
                if (event.key === 'Enter' || event.key === 'NumpadEnter') {
                    event.preventDefault();
                    event.currentTarget.blur();
                }
            }}
            onBlur={commit}
        />
    );
};

export const QAMEQHomePage: FC = () => {
    const { data: settings, setData: setSettings } = useDspSettingsContext();
    const { data: eelData, setData: setEelData, ready } = useEELDataContext();
    const [profiles, setProfiles] = useState<EQProfilesData>();
    const [busy, setBusy] = useState(false);
    const draft = useEQCreationDraft();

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
        if (draft.active && (name === 'preamp' || name === 'left_offset')) {
            eqCreationDraft.setPreamp(name, value);
            return;
        }
        const updated = eelData.parameters.map(parameter =>
            parameter.variable_name === name ? { ...parameter, current_value: value } : parameter
        );
        setEelData({ ...eelData, parameters: updated });
        // A parameter update swaps the runtime EEL file internally. Do not
        // change the provider's source path here: that would reload EEL data,
        // temporarily unmount the sliders, and steal Game Mode focus.
        Backend.setEELParam(name, value).catch(error => toast('EQ parameter error', String(error).slice(0, 100)));
    };

    return (
        <QAMPage dataProvider='dsp'>
            <PanelSection title='Equalizer'>
                {draft.active && <PanelSectionRow><Field label='Creating a new EQ profile' description='Temporary preamp values are being prepared. The currently active profile remains unchanged until you confirm creation.' /></PanelSectionRow>}
                <PanelSectionRow><ParameterToggle parameter='liveprog_enable' /></PanelSectionRow>
                {!draft.active && <PanelSectionRow>
                    <Field label='EQ profile' childrenLayout='below'>
                        <Dropdown rgOptions={options} selectedOption={profiles?.active} onChange={selectProfile} disabled={busy || !profiles} />
                    </Field>
                </PanelSectionRow>}
                {ready && eelData?.parameters
                    .filter(parameter => parameter.variable_name === 'preamp' || parameter.variable_name === 'left_offset')
                    .map(parameter => (
                        <PanelSectionRow key={parameter.variable_name}>
                            <ThrottledWaitSlider
                                label={`${parameter.description}: ${(draft.active ? draft.preamp[parameter.variable_name as 'preamp' | 'left_offset'] : parameter.current_value).toFixed(1)} dB`}
                                value={draft.active ? draft.preamp[parameter.variable_name as 'preamp' | 'left_offset'] : parameter.current_value}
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
    const [selected, setSelected] = useState('Default');
    const draft = useEQCreationDraft();
    const [name, setName] = useState(draft.editor.name);
    const [profileData, setProfileData] = useState<EQProfileData>({ filters: draft.editor.filters as EQFilter[] });
    const [editable, setEditable] = useState(true);
    const [isCreating, setIsCreating] = useState(false);
    const [busy, setBusy] = useState(false);
    const { setData: triggerEelReload } = useEELTriggerContext();
    const { data: dspSettings, setData: setDspSettings } = useDspSettingsContext();

    const refresh = useCallback(async () => {
        const result = await Backend.getEqProfiles();
        setProfiles(result.profiles);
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
        if (draft.active) {
            setName(draft.editor.name);
            setProfileData({ filters: draft.editor.filters as EQFilter[] });
            setIsCreating(true);
        } else {
            refresh().then(result => load(result.active)).catch(error => toast('EQ profiles', String(error)));
        }
    // Draft is intentionally restored only when the editor mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [refresh, load]);

    useEffect(() => {
        if (isCreating) eqCreationDraft.setEditor({ name, filters: profileData.filters });
    }, [isCreating, name, profileData]);

    const options = useMemo(() => profiles.filter(profile => profile.name !== 'Default').map(profile => ({ label: profile.name, data: profile.name })), [profiles]);

    const updateFilter = (id: number, patch: Partial<EQFilter>) => {
        const filters = profileData.filters.map(filter => filter.id === id ? { ...filter, ...patch } : filter);
        setProfileData({ ...profileData, filters });
        if (isCreating) eqCreationDraft.setEditor({ name, filters });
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
        // Begin with an empty profile; the currently active Liveprog stays untouched.
        setName('');
        setProfileData(emptyProfileData());
        eqCreationDraft.setEditor({ name: '', filters: [] });
        setIsCreating(true);
        setEditable(true);
        eqCreationDraft.begin();
    };

    const save = async () => {
        const currentDraft = eqCreationDraft.getSnapshot();
        const currentName = isCreating ? currentDraft.editor.name : name;
        const filtersToSave = isCreating ? currentDraft.editor.filters as EQFilter[] : profileData.filters;
        const targetName = isCreating ? currentName.trim() : (currentName.trim() || selected);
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
        const script = generateEELScript(targetName, { filters: filtersToSave });
        setBusy(true);
        try {
            // Read directly from the shared draft store so the latest slider
            // positions are saved even if React has not rendered the last update.
            const preampToSave = isCreating ? eqCreationDraft.getSnapshot().preamp : undefined;
            await Backend.saveEqProfile(targetName, script, preampToSave);
            const selectedResult = await Backend.selectEqProfile(targetName);
            if (dspSettings) setDspSettings?.({ ...dspSettings, liveprog_file: selectedResult.path });
            triggerEelReload?.({});
            const refreshed = await refresh();
            setSelected(targetName);
            setName(targetName);
            setIsCreating(false);
            eqCreationDraft.finish();
            setProfileData({ filters: filtersToSave });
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
                {isCreating && <PanelSectionRow><Field label='New profile draft' description='The previous profile is still active. Its sound will not change until you confirm creation.' /></PanelSectionRow>}
                {!isCreating && <PanelSectionRow>
                    <Field label='Profile to edit' childrenLayout='below'>
                        <Dropdown rgOptions={options} selectedOption={selected} onChange={option => load(String(option.data))} disabled={busy} />
                    </Field>
                </PanelSectionRow>}
                <PanelSectionRow>
                    <Field label='Profile name' childrenLayout='below'>
                        <EQNameField value={name} onChange={value => { setName(value); if (isCreating) eqCreationDraft.setEditor({ name: value, filters: profileData.filters }); }} placeholder='New profile name' />
                    </Field>
                </PanelSectionRow>
                <PanelSectionRow><Field description={`${profileData.filters.length} filters total — ${counts}`} /></PanelSectionRow>
                {!isCreating && <PanelSectionRow>
                    <ButtonItem layout='below' disabled={busy} onClick={createProfile}>Create profile</ButtonItem>
                </PanelSectionRow>}
                <PanelSectionRow>
                    <ButtonItem layout='below' disabled={busy || !editable} onClick={save}>{isCreating ? 'Confirm creation' : 'Save profile'}</ButtonItem>
                </PanelSectionRow>
                {!isCreating && <PanelSectionRow>
                    <ButtonItem layout='below' disabled={busy || selected === 'Default' || selectedProfile?.built_in} onClick={deleteSelected}>Delete profile</ButtonItem>
                </PanelSectionRow>}
                <PanelSectionRow><ButtonItem layout='below' disabled={busy || !editable} onClick={addFilter}>Add filter</ButtonItem></PanelSectionRow>
                {profileData.filters.map((filter, index) => (
                    <PanelSection key={filter.id}>
                        <PanelSectionRow>
                            <Field label={`Filter ${index + 1}`} childrenLayout='below'>
                                <Dropdown
                                    rgOptions={CHANNELS}
                                    selectedOption={filter.channel}
                                    focusable={true}
                                    onChange={option => updateFilter(filter.id, { channel: option.data as FilterChannel })}
                                />
                                <ButtonItem
                                    layout='below'
                                    onClick={event => showContextMenu(
                                        <Menu label='Filter type'>
                                            {FILTER_TYPES.map(option => (
                                                <MenuItem
                                                    key={option.data}
                                                    selected={filter.type === option.data}
                                                    onClick={() => updateFilter(filter.id, { type: option.data })}
                                                >
                                                    {option.label}
                                                </MenuItem>
                                            ))}
                                        </Menu>,
                                        event.currentTarget
                                    )}
                                >
                                    {FILTER_TYPES.find(option => option.data === filter.type)?.label ?? 'Peaking'}
                                </ButtonItem>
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
            </PanelSection>
        </QAMPage>
    );
};
