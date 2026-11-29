# Parametric Stereo EQ prototype

This is the first DSP prototype for the DeckSP parametric stereo EQ.

## What it implements

- One peaking (Peak) biquad for the left channel.
- One independent peaking (Peak) biquad for the right channel.
- Independent frequency, gain and Q parameters for each channel.
- RBJ Audio EQ Cookbook peaking-filter coefficient calculation.
- Separate filter delay state for each channel.

Parameter ranges:
- Frequency: 20–20,000 Hz (the script clamps the effective frequency below Nyquist).
- Gain: −12 to +12 dB.
- Q: 0.1–10.

A gain of 0 dB makes the corresponding band neutral.

## Loading the prototype

Copy `parametric_stereo_eq.eel` to a location readable by JamesDSP on Steam Deck, then select that file in DeckSP's existing **Liveprog** script selector and enable Liveprog. Do not disable or overwrite another DSP profile unless you have recorded its current settings.

The script is an experimental prototype. It has not yet been validated on a physical Steam Deck, and changing EEL parameters may cause JamesDSP to reload the script. Do not treat the current version as a production-ready editor or as proof of click-free live updates.

## Next implementation step

Validate script loading and audio output on Steam Deck, including channel isolation and coefficient stability. Then replace the six generic EEL sliders with a dedicated DeckSP editor and profile-backed dynamic filter configuration.
