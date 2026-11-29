# Parametric Stereo EQ prototype

This is the first DSP prototype for the DeckSP parametric stereo EQ.

## What it implements

- One peaking (Peak) biquad for the left channel.
- One independent peaking (Peak) biquad for the right channel.
- Independent frequency, EQ gain and Q parameters for each channel.
- Independent full-band channel level controls for left and right.
- RBJ Audio EQ Cookbook peaking-filter coefficient calculation.
- Separate filter delay state for each channel.

Parameter ranges:
- Frequency: 20–20,000 Hz (the script clamps the effective frequency below Nyquist).
- EQ gain: −12 to +12 dB.
- Q: 0.1–10.
- Channel level: −12 to +12 dB, applied to the entire corresponding channel after its peaking filter.

A gain of 0 dB makes the corresponding peaking band neutral. A channel level of 0 dB leaves that channel's overall level unchanged.

## Testing left/right channel routing

To check that Liveprog is actually processing both channels independently:

1. Select `parametric_stereo_eq_8_controls.eel` in DeckSP's **Liveprog** script selector and make sure Liveprog is enabled.
2. Set both `Left EQ gain` and `Right EQ gain` to 0 dB. This removes the frequency-selective EQ from the test.
3. Set `Left channel level` to −7 dB and `Right channel level` to +7 dB.
4. Play audio with content in both channels. The left channel should become substantially quieter while the right channel becomes louder. The difference between channel levels should be 14 dB.
5. Return both channel levels to 0 dB after the test.

The channel-level controls are full-band controls, not EQ bands. They are deliberately separate from the peaking-filter gain so channel routing can be tested without depending on the selected EQ frequency or Q.

If there is still no audible left/right difference, verify that the selected Liveprog script is this file and that Liveprog is enabled. If those are correct, the next diagnostic step is to inspect whether the EEL parameters are reaching the running DSP instance.

## Loading the prototype

DeckSP automatically installs the bundled script as `DeckSP_Parametric_Stereo_EQ_8_Controls.eel` in JamesDSP's Liveprog directory when the plugin initializes your user. In the **EEL Effect Script** section, open the script selector and choose `DeckSP_Parametric_Stereo_EQ_8_Controls.eel`, then enable Liveprog. No manual file copying is required. The managed file is refreshed from the installed DeckSP build when DeckSP initializes; your other EEL scripts are left untouched. Do not disable or overwrite another DSP profile unless you have recorded its current settings.

The eight-control script uses independent, explicitly separated left/right biquad state and coefficients. It is an experimental prototype. It has not yet been validated on a physical Steam Deck, and changing EEL parameters may cause JamesDSP to reload the script. Do not treat the current version as a production-ready editor or as proof of click-free live updates.

## Next implementation step

Validate script loading and audio output on Steam Deck, including channel isolation and coefficient stability. Then replace the generic EEL sliders with a dedicated DeckSP editor and profile-backed dynamic filter configuration.
