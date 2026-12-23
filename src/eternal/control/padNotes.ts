// Core 3.0.0 (Mark III plan, "Each controller, one by one"): the short lines Core Control and Check a controller show about a
// controller, so nothing that can't work looks like it should (the Pro 3 off D mode, the Arcade's lock, Share over
// Bluetooth…). Pure, for node tests.

export type PadNote = { text: string; tone?: "warn" };

/** The Pro 3's mode switch, from the ids it came in with: D (8BitDo's own), X (an Xbox 360 pad) or S (a Switch pad). */
export function pro3Mode(vendor: number): "D" | "X" | "S" {
  return vendor === 0x045e ? "X" : vendor === 0x057e ? "S" : "D";
}

export function padNotes(kind: string, vendor: number, connection: string | null, extra?: { nunchuk?: boolean; lockLikely?: boolean }): PadNote[] {
  const bluetooth = /bluetooth/i.test(connection ?? "");
  switch (kind) {
    case "pro3": {
      const mode = pro3Mode(vendor);
      const notes: PadNote[] = mode === "D" ? [{ text: "D mode: every button and the gyro reach the PC." }]
        : [{ text: `On ${mode}, L4, R4, PL, PR and the gyro never reach the PC. Slide the switch on its back to D (you'll likely need to pair it again).`, tone: "warn" }];
      notes.push({ text: "L2 and R2 each have a switch on the back. On the short click a trigger is only on or off, so its soft-pull setting has no effect." });
      return notes;
    }
    case "xbox":
      return [
        ...(bluetooth ? [{ text: "Over Bluetooth, Share may not reach Core. The cable or Microsoft's adapter brings it.", tone: "warn" as const }] : []),
        { text: "Trigger rumble reaches the triggers when a game sees your controller as it is (Game sees your controller)." },
      ];
    case "gamecube":
      return [{ text: "A full pull stays a full pull, and a half pull is half (the light shield). R and L never press Z or ZL." },
        { text: "The round and star buttons show only if Windows sends them." }];
    case "n64":
      return [{ text: "Check a controller shows where each C button lands, and keeps it for the tour report, so its own map can follow." }, { text: "Rumble works only on a Switch or an Analogue 3D, not on a PC." }];
    case "arcade":
      return [{ text: "P1 and P2 copy another button inside the controller, so Core sees the button they copy." },
        { text: "With the lock dial on, Xbox, View, Menu, Share, star, profile and light go quiet, so Home shortcuts and Jarvis stop until you turn it off.",
          tone: extra?.lockLikely ? "warn" : undefined },
        { text: "Left and right pressed together stays the controller's own job." }];
    case "dualsense":
      return [{ text: "Its back buttons copy Cross and Circle, set on the controller itself. Mute mutes your mics." }];
    case "steam2026":
      return [{ text: "⋯ is a button of its own now, so it can have any job." }];
    case "wiimote":
      return [{ text: "Dolphin owns the remote in Wii games. Here it moves Core's menus." },
        { text: extra?.nunchuk ? "Nunchuk in: its stick moves like the D-pad, C turns pages like L1 and Z like R1." : "No Nunchuk in." }];
    default:
      return [];
  }
}
