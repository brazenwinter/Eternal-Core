// Core 3.2.0 (board M32Party): the line under Jarvis in Core's own page while he talks in a call ("Friends can't hear you", the
// friends small and dim), and, as Jarvis is done, "Friends can hear you". One hook in the voice panel (controls/VoicePanel.tsx)
// draws it; PartyBack.tsx draws the card on its own once the panel has gone.
import { BackCard, QuietLine } from "./PartyParts";
import { useParty } from "./party";

export function PartyLine() {
  const party = useParty();
  if (party.state === "quiet") return <QuietLine line={party.line} sub={party.sub} friends={party.friends} twoMics={party.twoMics} />;
  if (party.state === "back") return <BackCard line={party.line} sub={party.sub} friends={party.friends} warn={party.warn} />;
  return null;
}
