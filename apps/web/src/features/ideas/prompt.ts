import type { AccountDto, IdeaDto } from '@scc/shared';

const STAGE = { idea: 'script', making: 'making', ready: 'ready' };

/** What the user pastes into the chat where the videos are made. The answer comes back through the paste box. */
export function promptFor(accounts: AccountDto[], known: IdeaDto[]): string {
  const channels = accounts.map((a) => `${a.label} (${a.platform === 'youtube' ? 'YouTube' : 'Instagram'})`).join(', ');
  const list = known.filter((v) => v.series).map((v) => `- ${v.series} | ${v.part ?? '-'} | ${v.title} | ${STAGE[v.stage]} | ${v.details.version ?? '-'}`);
  return `Make a list of all the videos we have made, are making, or have written a script for, so I can paste it into my planner.

Look at the real files, folders, notes and scripts you can reach, and at our chats. Do not guess and do not invent anything. If you do not know something, leave that field out. Take only the latest version of each video. Do not change, move or upload any file.

Answer with ONE JSON code block and nothing else, in exactly this form:

{"videos": [
  {
    "series": "name of the series, the same for all its parts",
    "part": 1,
    "name": "name of this part or video",
    "channel": "the channel it is for",
    "stage": "script, making or ready",
    "version": "v3",
    "seconds": 52,
    "youtubeTitle": "final YouTube title",
    "otherTitles": ["backup titles"],
    "description": "full YouTube description",
    "tags": "tags, separated, by commas",
    "comment": "pinned comment",
    "caption": "full Instagram caption with hashtags",
    "script": "the voiceover, only while stage is script",
    "notes": "anything I should remember when I upload it",
    "uploaded": ["youtube", "instagram"]
  }
]}

Rules:
- One entry per video. "part" is a number, and is left out when the series has no parts in order.
- "ready" means the final video file exists. "making" means it is being made. "script" means only the script or the idea exists.
- "uploaded" is only for videos I told you I have already uploaded. Otherwise leave it out.
- Copy titles, descriptions, tags and captions word for word from the final text files.
- It has to be valid JSON: write line breaks inside a text as \\n and quotes as \\". If you can run code, build it with a JSON library.
- If it is too long for one answer, stop after a complete entry, close the JSON, and give the rest when I say "next".
${channels ? `\nMy channels: ${channels}.\n` : ''}${
    list.length
      ? `\nMy planner already has these (series | part | name | stage | version). Use exactly the same series names and part numbers. Send only videos that are new, or where something changed, such as the stage, the version or a title. If nothing changed, say so.\n${list.join('\n')}\n`
      : ''
  }`;
}
