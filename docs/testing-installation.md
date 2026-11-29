# Installing the DeckSP testing fork

This guide installs the test build from the `feature/parametric-stereo-eq` branch.
It does not change the upstream DeckSP project or its `main` branch.

## 1. Build availability

Every push to `feature/parametric-stereo-eq` starts the GitHub Actions workflow
**Build DeckSP testing release**. The workflow builds the frontend, assembles a
Decky-compatible ZIP archive with a single top-level `DeckSP/` plugin folder,
and publishes or replaces the asset in the `testing` prerelease.

Stable download URL:

`https://github.com/Ultrasaur/DeckSP/releases/download/testing/DeckSP.zip`

The URL stays the same when the testing build is refreshed. A build is ready
only after the workflow has completed successfully.

## 2. Install on Steam Deck

1. Make sure Decky Loader is installed and working.
2. Open Decky's settings and enable Developer Mode if it is not already enabled.
3. Open the Decky developer section and choose **Install Plugin from URL**.
4. Paste the download URL above and confirm.
5. Wait for Decky to finish installing the plugin, then reopen the Quick Access Menu.
6. If the plugin does not appear, restart Decky Loader from its settings menu.

If an upstream DeckSP installation is already present, avoid installing a second
copy over it. First decide whether to replace the existing plugin; back up any
important profiles/settings before uninstalling it. The fork uses the same
plugin identity as DeckSP.

## 3. Update from inside DeckSP

After the plugin has been installed once, future testing builds can be installed
from the plugin itself:

1. Wait until **Build DeckSP testing release** has completed successfully for the latest push.
2. Open DeckSP in the Quick Access Menu.
3. Open **Plugin** settings.
4. Select **Install latest DeckSP testing update** and wait for the confirmation toast.
5. Restart Steam Deck or Decky Loader so the updated frontend and backend are loaded.

The updater downloads the fixed `testing` release asset from this repository,
validates the ZIP structure and DeckSP metadata, then copies the plugin files
into DeckSP's installed directory. User settings and profiles are stored outside
that directory and are not replaced.

The initial installation still uses **Install Plugin from URL**. The in-plugin
updater is for subsequent updates. It does not restart Decky automatically.

## Notes

- The release is a prerelease intended for testing, not a stable public release.
- The archive contains one top-level `DeckSP/` directory with `plugin.json`,
  `package.json`, `main.py`, `dist`, `py_modules`, `defaults`,
  `resources`, `assets`, `README.md`, and `LICENSE`.
- The build workflow checks the expected ZIP paths and metadata, but it does
  not test installation or audio playback on physical Steam Deck hardware.


## 4. Selecting the bundled parametric EQ in Gaming Mode

DeckSP includes the experimental parametric stereo EQ script in its plugin
assets. When DeckSP initializes the Steam user, it copies the script to
JamesDSP's Liveprog directory as:

`DeckSP_Parametric_Stereo_EQ.eel`

In the Quick Access Menu, open DeckSP, find **EEL Effect Script**, open the
script selector, and choose **DeckSP_Parametric_Stereo_EQ.eel**. Then enable
Liveprog. There is no need to use Desktop Mode, a file manager, or a terminal
to copy the script manually. The bundled file is refreshed when DeckSP
initializes after a plugin update; other EEL scripts are not modified.
