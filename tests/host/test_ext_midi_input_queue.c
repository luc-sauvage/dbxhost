#include <stdio.h>
#include <string.h>

#include "shadow_led_queue.h"

static int failures;
static shadow_control_t control;
static shadow_control_t *control_ptr = &control;
static uint8_t midi_out[HW_MIDI_OUT_SIZE];
static uint8_t ui_ring[HW_MIDI_OUT_SIZE];
static uint8_t *ui_midi = ui_ring;

#define CHECK(cond, msg) do { \
    if (!(cond)) { fprintf(stderr, "FAIL: %s\n", msg); failures++; } \
} while (0)

static void begin_host(void) {
    memset(&control, 0, sizeof(control));
    memset(midi_out, 0, sizeof(midi_out));
    memset(ui_ring, 0, sizeof(ui_ring));
    led_queue_host_t host = {
        .midi_out_buf = midi_out,
        .shadow_control = &control_ptr,
        .shadow_ui_midi_shm = &ui_midi,
        .passthrough_ccs = NULL,
    };
    led_queue_init(&host);
}

static void test_channel_separates_same_pitch_and_release_cancels_pending_on(void) {
    begin_host();
    shadow_queue_input_led(0x29, 0x95, 60, 100, 2);
    shadow_queue_input_led(0x29, 0x96, 60, 90, 3);
    shadow_flush_pending_input_leds();

    CHECK(ui_ring[0] == 0x22 && ui_ring[1] == 0x95 &&
          ui_ring[2] == 60 && ui_ring[3] == 100,
          "first channel keeps its original source channel and note-on");
    CHECK(ui_ring[4] == 0x23 && ui_ring[5] == 0x96 &&
          ui_ring[6] == 60 && ui_ring[7] == 90,
          "same pitch on another channel is queued independently");
    CHECK(control.midi_ready == 2, "both channel-distinct note-ons are published");

    shadow_queue_input_led(0x29, 0x97, 61, 80, 4);
    shadow_cancel_pending_input_led(4, 61);
    shadow_flush_pending_input_leds();
    CHECK(ui_ring[8] == 0 && control.midi_ready == 2,
          "a release cancels a note-on that has not reached the UI ring");
}

int main(void) {
    test_channel_separates_same_pitch_and_release_cancels_pending_on();
    if (failures) {
        fprintf(stderr, "test_ext_midi_input_queue: %d FAILED\n", failures);
        return 1;
    }
    puts("test_ext_midi_input_queue: OK");
    return 0;
}
