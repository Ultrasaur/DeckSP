import { useEffect, useState } from 'react';

type EQCreationDraft = { active: boolean; preamp: { preamp: number; left_offset: number }; editor: { name: string; filters: any[] }; };
const initial: EQCreationDraft = { active: false, preamp: { preamp: 0, left_offset: 0 }, editor: { name: '', filters: [] } };
let state: EQCreationDraft = initial;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());
export const eqCreationDraft = {
    begin() { state = { active: true, preamp: { preamp: 0, left_offset: 0 }, editor: { name: '', filters: [] } }; notify(); },
    setEditor(editor: { name: string; filters: any[] }) { state = { ...state, editor }; notify(); },
    setPreamp(name: 'preamp' | 'left_offset', value: number) { state = { ...state, preamp: { ...state.preamp, [name]: value } }; notify(); },
    finish() { state = initial; notify(); },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot() { return state; }
};
export function useEQCreationDraft() {
    const [snapshot, setSnapshot] = useState(state);
    useEffect(() => eqCreationDraft.subscribe(() => setSnapshot(eqCreationDraft.getSnapshot())), []);
    return snapshot;
}
