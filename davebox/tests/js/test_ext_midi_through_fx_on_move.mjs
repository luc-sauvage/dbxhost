import './_bulk_get_stub.mjs';
/* tests/js/test_ext_midi_through_fx_on_move.mjs — a keyboard on a MOVE track
 * that plays through its MIDI FX (Josh, 2026-10-14: "external midi in bypasses
 * the midi fx").
 *
 * Move normally plays a Move track's keyboard itself, so the effect never saw
 * it. With the track's MIDI FX on (S.trackFxSlot), the host must hold its NOTES
 * back from Move (remap value 0x80 | channel) and the engine must PLAY them
 * ("eon"/"eoff", through the effect) instead of only capturing them. Its CC,
 * pressure and bend stay Move's: Move echoes those, so the engine must never
 * send them. Runs the whole UI through onMidiMessageExternal and the tick.
 */
let failed = 0;
function ok(label) { console.log(`  ok   — ${label}`); }
function bad(label, e) { console.error(`  FAIL — ${label}: ${e && e.stack ? e.stack : e}`); failed = 1; }
function step(label, fn) { try { fn(); ok(label); } catch (e) { bad(label, e); } }
function assert(c, m) { if (!c) throw new Error(m); }

let STEP_VEL = '40';
const leds = {};                     /* note -> colour, NoteOn only */
globalThis.host_system_cmd = () => 0; globalThis.host_read_file = () => '';
globalThis.host_ui_publish = () => false;   /* the Screen view: nobody watching */
globalThis.host_file_exists = () => false; globalThis.host_write_file = () => true;
globalThis.host_ensure_dir = () => true; globalThis.host_remove_dir = () => true;
const sets = [];
globalThis.host_module_set_param = (k, v) => { sets.push([k, String(v)]); };
globalThis.host_module_set_params = () => true;
const midiSends = [];
globalThis.shadow_send_midi_to_dsp = (slot, msg) => { midiSends.push([slot, Array.from(msg)]); return true; };
globalThis.host_module_get_param = (k) => (/^t0_l0_step_\d+_vel$/.test(k) ? STEP_VEL : /_step_\d+_/.test(k) ? '0' : '');
globalThis.shadow_get_param = () => '';
globalThis.shadow_set_param = () => 1;
globalThis.shadow_set_params = () => true; globalThis.shadow_get_params = () => '';
globalThis.host_vol_block = () => {}; globalThis.host_edit_cc_block = () => {};
globalThis.host_autosave_hold = () => {};
globalThis.clear_screen = () => {}; globalThis.print = () => {}; globalThis.fill_rect = () => {};
globalThis.draw_rect = () => {}; globalThis.stipple_rect = () => {};
globalThis.text_width = (t) => Math.max(0, String(t).length * 6 - 1);
globalThis.set_pixel = () => {}; globalThis.pixel_print = () => {}; globalThis.flush_display = () => {};
globalThis.move_midi_internal_send = (m) => { const a = Array.from(m);
    if (a.length >= 4 && (a[1] & 0xF0) === 0x90) leds[a[2]] = a[3]; return true; };
globalThis.move_midi_external_send = () => {}; globalThis.set_led = () => {};
const remap = {};                    /* in_ch -> value, as the host's table */
globalThis.host_ext_midi_remap_clear = () => { for (const k of Object.keys(remap)) delete remap[k]; };
globalThis.host_ext_midi_remap_set = (i, v) => { remap[i] = v; };
globalThis.host_ext_midi_remap_enable = () => {};

async function main() {
await import('../../ui/ui.js');
const { S } = await import('../../ui/ui_state.mjs');
const { BANKS, PAD_MODE_DRUM } = await import('../../ui/ui_constants.mjs');
const { openGlobalMenu } = await import('../../ui/ui_menu.mjs');

S.ledInitComplete = true; S.stateLoading = false; S.bootSplashMs = 0;
S.awaitingProjectSelect = false; S.sessionView = false; S.activeTrack = 0;
for (let i = 0; i < 8; i++) { S.trackRoute[i] = 0; S.trackChannel[i] = 1; }
S.bankParams = Array.from({ length: 8 }, () => Array.from({ length: BANKS.length }, () => new Array(8).fill(0)));
S.tickCount = 1000; S.pendingDspSync = 0; S.pendingSetLoad = false;
S.clockFollowTicks = true; S.playing = false;
S.trackPadMode[1] = 0; S.activeTrack = 1; S.midiInChannel = 0;
const ext = (st, n, v, sourceCh = st & 0x0F) =>
    globalThis.onMidiMessageExternal(new Uint8Array([st, n, v, sourceCh]));
const ticks = (n) => { for (let i = 0; i < n; i++) { S.tickCount++; globalThis.tick(); } };
const live = (t) => sets.filter(([k]) => k === 't' + t + '_live_notes').map(([, v]) => v).join(' | ');
const is = (got, want, what) => assert(got === want, what + ': got "' + got + '", want "' + want + '"');

S.trackRoute[1] = 1; S.trackChannel[1] = 3;          /* Move instrument on channel 3 -> index 2 */
step('CONTROL: effect off — the remap passes notes to Move, the engine only captures', () => {
    S.trackFxSlot[1] = 0; ticks(2);
    assert(remap[0] === 2 && remap[2] === undefined, 'remap: ' + JSON.stringify(remap));
    sets.length = 0;
    ext(0x92, 60, 100); ticks(1); ext(0x82, 60, 0); ticks(1);
    is(live(1), 'con 60 100 | coff 60', 'capture only');
});
step('⭐⭐ effect on — the host holds the notes back from Move, on every channel incl. the track\'s own', () => {
    S.trackFxSlot[1] = 1; ticks(2);
    for (let i = 0; i < 16; i++) assert(remap[i] === (0x80 | 2), 'channel ' + i + ': ' + remap[i]);
});
step('⭐⭐ ...and the engine PLAYS the keyboard (through the effect), not just captures it', () => {
    sets.length = 0;
    ext(0x92, 60, 100); ticks(1); ext(0x82, 60, 0); ticks(1);
    is(live(1), 'eon 60 100 | eoff 60', 'played');
});
step('⭐ CC / bend never go through the engine (Move echoes them: no cascade)', () => {
    sets.length = 0;
    ext(0xB2, 1, 64); ext(0xE2, 0, 70); ticks(1);
    is(live(1), '', 'continuous controllers');
});
step('⭐ a note held across switching the effect OFF still closes in the engine', () => {
    sets.length = 0;
    ext(0x92, 64, 90); ticks(1);
    S.trackFxSlot[1] = 0;
    ext(0x82, 64, 0); ticks(1);
    is(live(1), 'eon 64 90 | eoff 64', 'held across the switch');
});
step('⭐ a note held across a TRACK switch is closed in the engine (its off will be filtered out)', () => {
    S.trackFxSlot[1] = 1; ticks(2); sets.length = 0;
    ext(0x92, 67, 90); ticks(1);
    S.activeTrack = 2; S.trackRoute[2] = 0; ticks(2);
    assert(/eoff 67/.test(live(1)), 'not closed: "' + live(1) + '"');
    S.activeTrack = 1;
});
step('a drum Move track with its effect on: the hit is played too', () => {
    S.trackPadMode[1] = PAD_MODE_DRUM; S.trackFxSlot[1] = 1; ticks(2); sets.length = 0;
    ext(0x92, 36, 110); ticks(1); ext(0x82, 36, 0); ticks(1);
    is(live(1), 'eon 36 110 | eoff 36', 'drum hit');
    S.trackPadMode[1] = 0;
});
step('channel-per-track routes simultaneous same-pitch notes to their channel tracks', () => {
    S.midiInputMode = 1; S.midiInChannel = 16; S.activeTrack = 7;
    S.trackRoute.fill(0); S.trackFxSlot.fill(0);
    ticks(2); sets.length = 0;
    ext(0x90, 60, 100, 0); ext(0x91, 60, 90, 1); ticks(1);
    assert(live(0).includes('on 60 100'), 'channel 1 did not reach track 1: ' + live(0));
    assert(live(1).includes('on 60 90'), 'channel 2 did not reach track 2: ' + live(1));
    ext(0x80, 60, 0, 0); ext(0x81, 60, 0, 1); ticks(1);
    assert(live(0).includes('off 60'), 'channel 1 release missed track 1: ' + live(0));
    assert(live(1).includes('off 60'), 'channel 2 release missed track 2: ' + live(1));
});
step('a non-selected mapped Move track is not mistaken for the selected track sequencer echo', () => {
    S.activeTrack = 0; S.trackRoute[1] = 1; S.trackChannel[1] = 3; S.trackFxSlot[1] = 0;
    S.seqActiveNotes.clear(); S.seqActiveNotes.add(64);
    S.recordArmed = true; S.recordArmedTrack = 1; S.recordCountingIn = false;
    S._recNoteOns.length = 0; S._recNoteOffs.length = 0;
    ext(0x92, 64, 100, 1);
    assert(S._recNoteOns.some((note) => note.rt === 1 && note.pitch === 64 && note.ext),
        'target track recording was suppressed by selected-track notes');
    ext(0x82, 64, 0, 1);
    S.recordArmed = false; S.recordArmedTrack = -1; S.seqActiveNotes.clear();
    S._recNoteOns.length = 0; S._recNoteOffs.length = 0;
    S.trackRoute[1] = 0;
});
step('channel-per-track routes controllers and ignores channels with no track', () => {
    midiSends.length = 0;
    ext(0xB1, 1, 64, 1); ticks(1);
    assert(midiSends.some(([slot, msg]) => slot === 1 &&
        msg[0] === (0xB0 | ((S.trackChannel[1] - 1) & 0x0F)) &&
        msg[1] === 1 && msg[2] === 64),
    'controller did not reach track 2: ' + JSON.stringify(midiSends));
    midiSends.length = 0; sets.length = 0;
    ext(0xB8, 1, 64, 8); ext(0x98, 61, 100, 8); ticks(1);
    assert(midiSends.length === 0, 'channel 9 controller was routed: ' + JSON.stringify(midiSends));
    for (let t = 0; t < 8; t++)
        assert(live(t) === '', 'channel 9 was routed to track ' + (t + 1) + ': ' + live(t));
});
step('original input channels disambiguate Move tracks sharing an output channel', () => {
    S.trackRoute[0] = 1; S.trackRoute[1] = 1;
    S.trackChannel[0] = 3; S.trackChannel[1] = 3;
    S.trackFxSlot[0] = 1; S.trackFxSlot[1] = 1;
    S.activeTrack = 6; ticks(2);
    assert(remap[0] === 0x82 && remap[1] === 0x82,
        'both source channels should remap to the shared Move output: ' + JSON.stringify(remap));
    sets.length = 0;
    ext(0x92, 64, 95, 0); ext(0x92, 64, 90, 1); ticks(1);
    assert(live(0).includes('eon 64 95'), 'source channel 1 missed track 1: ' + live(0));
    assert(live(1).includes('eon 64 90'), 'source channel 2 missed track 2: ' + live(1));
    ext(0x82, 64, 0, 0); ext(0x82, 64, 0, 1); ticks(1);
    assert(live(0).includes('eoff 64'), 'source channel 1 release missed track 1: ' + live(0));
    assert(live(1).includes('eoff 64'), 'source channel 2 release missed track 2: ' + live(1));
});
step('Project Settings toggles channel-per-track mode and hides the legacy filter', () => {
    S.midiInputMode = 0;
    openGlobalMenu();
    let toggle = S.globalMenuItems.find((item) => item.label === 'MIDI per Trk');
    assert(toggle && toggle.get() === false, 'toggle missing or not off by default');
    assert(S.globalMenuItems.some((item) => item.label === 'MIDI In'), 'legacy MIDI In row missing');
    toggle.set(true);
    assert(S.midiInputMode === 1, 'toggle did not enable mapped routing');
    assert(!S.globalMenuItems.some((item) => item.label === 'MIDI In'), 'legacy filter still visible');
    assert(sets.some(([key, value]) => key === 'midi_in_mode' && value === '1'),
        'DSP-backed setting was not updated');
    toggle = S.globalMenuItems.find((item) => item.label === 'MIDI per Trk');
    toggle.set(false);
    assert(S.globalMenuItems.some((item) => item.label === 'MIDI In'), 'legacy MIDI In row did not return');
});
if (failed) { console.log('FAIL: external MIDI through MIDI FX on a Move track'); process.exit(1); }
console.log('PASS: external MIDI through MIDI FX on a Move track');
process.exit(0);
}
main().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
