import { definePlugin, routerHook } from "@decky/api"
import { RiEqualizerLine } from "react-icons/ri";
import { PluginManager } from './controllers/PluginManager';
import { PagerLinker, QAMPager } from './components/qam/pager/QAMPager';
import { QAMTitleView } from './components/qam/QAMTitleView';
import { infoRoute, PLUGIN_NAME } from './defines/constants';
import { QAMPluginSettingsPage } from './components/qam/pager/QAMPluginSettingsPage';
import { QAMDataProvider } from './components/dataProviders/QAMDataProvider';
import { profileManager } from './controllers/ProfileManager';
import { InfoPage } from './components/routePages/InfoPage';
import { QAMStyles } from './components/qam/QAMStyles';
import { FC } from 'react';
import { QAMEQHomePage, QAMEQEditorPage } from './components/qam/pager/QAMEQPages';

export default definePlugin(() => {
    routerHook.addRoute(infoRoute, () => <InfoPage />);
    const disposePlugin = PluginManager.init();
    const pagerLinker = new PagerLinker();

    const PagerWrapper: FC<{}> = ({ }) => (
        <QAMPager pagerLinker={pagerLinker}>
            <QAMEQHomePage />
            <QAMEQEditorPage />
            <QAMPluginSettingsPage />
        </QAMPager>
    );

    return {
        name: PLUGIN_NAME,
        titleView: <QAMTitleView title={PLUGIN_NAME} pagerLinker={pagerLinker} />,
        title: <></>,
        content: (
            <QAMDataProvider>
                <PagerWrapper />
                <QAMStyles />
            </QAMDataProvider>
        ),
        alwaysRender: true,
        icon: <RiEqualizerLine />,
        onDismount() {
            profileManager.activeGameReactionDisposer?.();
            routerHook.removeRoute(infoRoute);
            disposePlugin();
        },
    };
});
