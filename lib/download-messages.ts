import type { DownloadJobStatus } from "@/lib/download-job";

export type DownloadStage = "sending" | DownloadJobStatus;

// Playful status lines; one is picked at random and rotated while a stage lasts.
// Lines and kaomoji are joined with two spaces, which pickMessage uses to split them again.
export const stageMessages: Record<DownloadStage, readonly string[]> = {
  sending: [
    "Folding your link into a paper plane…",
    "Sending your link by carrier pigeon…",
    "Knocking politely on the downloader's door…",
    "Sliding your link under the server's door…",
    "Whispering your link to the robots…",
    "Packing your link a little lunchbox…",
  ],
  queued: [
    "Waiting in line behind a very slow snail…",
    "Taking a number at the download counter…",
    "Your video is in the queue, sipping bubble tea…",
    "Warming up the tiny hamsters…",
    "Stretching before the big download…",
    "Polishing the download buttons, just in case…",
    "Waiting for a free slot. Patience is a pixel virtue.",
    "Queued! Humming the elevator music…",
  ],
  downloading: [
    "Scooping up pixels with a tiny spoon…",
    "Gently tugging the video out of the internet…",
    "Fetching frames, one sparkle at a time…",
    "Bribing the servers with cookies…",
    "Counting frames: 1, 2, lots…",
    "Vacuuming bits off the CDN…",
    "Teaching the video to fit through the tubes…",
    "Catching falling frames in a butterfly net…",
    "Asking the video nicely to come home…",
    "Stitching video and audio with a pink thread…",
  ],
  uploading: [
    "Wrapping your video in bubble wrap…",
    "Mailing it to the file cloud…",
    "Tying a cute bow on your download…",
    "Uploading at the speed of cute…",
    "Asking the cloud to hold this for a sec…",
    "Stamping the package: fragile, very adorable…",
    "Carrying it up the cloud stairs, one byte at a time…",
  ],
  complete: [
    "Ta-da! Your video is ready!",
    "Done! Fresh out of the oven.",
    "All wrapped up and ready to go!",
    "Mission accomplished, captain!",
    "Delivered with extra sparkles!",
    "Your video arrived safe and sound!",
  ],
  failed: [
    "Oops, this video slipped through our fingers. Try another link?",
    "The hamsters tripped. This video couldn't be downloaded or uploaded.",
    "The internet said no this time. Maybe try another video?",
    "Something went bonk. This one couldn't be fetched.",
    "This video is playing hard to get. Try a different link?",
  ],
  cancelled: [
    "Too chunky! This one was stopped or went over the size limit.",
    "This download got stopped, maybe it was too big for the bag.",
    "That video wouldn't fit in the box (size limit) or was cancelled.",
  ],
};

// Kaomoji are paired with the lines at random, so the same line rarely looks the same twice.
export const stageKaomoji: Record<DownloadStage, readonly string[]> = {
  sending: ["(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧", "ε=ε=(ノ≧∇≦)ノ", "( •̀ω•́ )✧", "(っ˘ω˘ς )", "ヾ(•ω•`)o"],
  queued: ["(｡•́︿•̀｡)", "(¬_¬ )", "( ˘▽˘)っ旦", "(￣ω￣;)", "(・_・ヾ", "(´-ω-`)"],
  downloading: ["(ง •̀_•́)ง", "٩(ˊᗜˋ*)و", "(ﾉ>ω<)ﾉ", "(๑•̀ㅂ•́)و✧", "ᕦ(ò_óˇ)ᕤ", "(*•̀ᴗ•́*)و ̑̑"],
  uploading: ["( ´ ▽ ` )ﾉ", "(っ´▽`)っ", "ヽ(・∀・)ﾉ", "(ﾉ´ヮ`)ﾉ*: ･ﾟ", "(o˘◡˘o)"],
  complete: ["(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧", "٩(◕‿◕｡)۶", "(≧◡≦) ♡", "ヽ(°〇°)ﾉ", "(＾▽＾)", "o(≧▽≦)o"],
  failed: ["(╥﹏╥)", "(；´Д｀)", "(ノ_<。)", "(×_×)", "(っ˘̩╭╮˘̩)っ"],
  cancelled: ["(・へ・)", "(＞﹏＜)", "( ˘･з･)", "(￣^￣)"],
};

function randomItem<T>(items: readonly T[]) {
  return items[Math.floor(Math.random() * items.length)];
}

export function pickMessage(stage: DownloadStage, previous?: string) {
  const pool = stageMessages[stage];
  const previousLine = previous?.split("  ")[0];
  const choices = pool.length > 1 ? pool.filter((message) => message !== previousLine) : pool;
  return `${randomItem(choices)}  ${randomItem(stageKaomoji[stage])}`;
}
