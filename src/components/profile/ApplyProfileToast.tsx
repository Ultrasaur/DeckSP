import { FC } from 'react';
import { toast } from '../../lib/utils';
import { Backend } from '../../controllers/Backend';

const AppliedEQProfileTitle: FC<{ name: string }> = ({ name }) => (
    <div style={{ gap: '4px', display: 'flex', alignItems: 'center' }}>
        EQ profile: {name}
    </div>
);

export const ToastAppliedProfile = async (_profile: unknown, _profileManager: unknown, isManuallyApplied?: boolean) => {
    let eqProfileName = 'Default';
    try {
        const profiles = await Backend.getEqProfiles();
        eqProfileName = profiles?.active || 'Default';
    } catch {
        // Keep the notification useful even if profile lookup temporarily fails.
    }
    toast(
        <AppliedEQProfileTitle name={eqProfileName} />,
        `EQ profile active — audio profile ${isManuallyApplied ? 'manually' : 'automatically'} applied`
    );
};
