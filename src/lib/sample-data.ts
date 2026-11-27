import type { CaptionStyle, TranscriptWord } from "@/db/schema";

export interface SampleClipSeed {
  title: string;
  viralScore: number;
  viralReason: string;
  startTime: number;
  endTime: number;
  captionStyle: CaptionStyle;
  renderedVideoKey: string;
  transcriptWords: TranscriptWord[];
}

export const SAMPLE_PROJECT_TITLE =
  "Founder Playbook: Scaling B2B AI Products to $10M ARR (Sample)";

export const SAMPLE_SOURCE_VIDEO_KEY =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4";

export const SAMPLE_PROJECT_DURATION_SECONDS = 420;

export const SAMPLE_CLIPS: SampleClipSeed[] = [
  {
    title: "Why 90% of AI Startups Fail Before Product-Market Fit",
    viralScore: 94,
    viralReason:
      "Strong contrarian opening hook in the first 2.5 seconds, high retention pacing, and concrete tactical takeaway for founders.",
    startTime: 0,
    endTime: 15,
    captionStyle: "hormozi_green",
    renderedVideoKey:
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
    transcriptWords: [
      { word: "Ninety", start: 0.2, end: 0.65 },
      { word: "percent", start: 0.65, end: 1.05 },
      { word: "of", start: 1.05, end: 1.2 },
      { word: "AI", start: 1.2, end: 1.5 },
      { word: "startups", start: 1.5, end: 2.0 },
      { word: "build", start: 2.05, end: 2.4 },
      { word: "features", start: 2.4, end: 2.95 },
      { word: "nobody", start: 2.95, end: 3.45 },
      { word: "actually", start: 3.45, end: 3.9 },
      { word: "pays", start: 3.9, end: 4.3 },
      { word: "for.", start: 4.3, end: 4.7 },
      { word: "Instead,", start: 5.0, end: 5.55 },
      { word: "start", start: 5.6, end: 5.95 },
      { word: "with", start: 5.95, end: 6.2 },
      { word: "one", start: 6.2, end: 6.5 },
      { word: "painful", start: 6.5, end: 7.05 },
      { word: "workflow", start: 7.05, end: 7.65 },
      { word: "and", start: 7.7, end: 7.95 },
      { word: "automate", start: 7.95, end: 8.6 },
      { word: "the", start: 8.6, end: 8.85 },
      { word: "entire", start: 8.85, end: 9.35 },
      { word: "outcome", start: 9.35, end: 9.9 },
      { word: "from", start: 9.9, end: 10.25 },
      { word: "day", start: 10.25, end: 10.6 },
      { word: "one.", start: 10.6, end: 11.1 },
    ],
  },
  {
    title: "The 3-Second Hook Formula That Doubled Our Demo Requests",
    viralScore: 89,
    viralReason:
      "Quantified growth claim paired with an actionable 3-step framework that drives saves and shares on LinkedIn & Reels.",
    startTime: 18,
    endTime: 33,
    captionStyle: "clean_white",
    renderedVideoKey:
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
    transcriptWords: [
      { word: "We", start: 18.2, end: 18.45 },
      { word: "changed", start: 18.45, end: 18.95 },
      { word: "just", start: 18.95, end: 19.3 },
      { word: "the", start: 19.3, end: 19.5 },
      { word: "first", start: 19.5, end: 19.9 },
      { word: "three", start: 19.9, end: 20.3 },
      { word: "seconds", start: 20.3, end: 20.85 },
      { word: "of", start: 20.85, end: 21.05 },
      { word: "every", start: 21.05, end: 21.45 },
      { word: "clip,", start: 21.45, end: 21.9 },
      { word: "and", start: 22.1, end: 22.35 },
      { word: "inbound", start: 22.35, end: 22.9 },
      { word: "demo", start: 22.9, end: 23.35 },
      { word: "pipeline", start: 23.35, end: 23.95 },
      { word: "doubled", start: 23.95, end: 24.5 },
      { word: "in", start: 24.5, end: 24.7 },
      { word: "fourteen", start: 24.7, end: 25.3 },
      { word: "days.", start: 25.3, end: 25.85 },
    ],
  },
  {
    title: "Stop Selling Tools — Sell Verified Time Saved",
    viralScore: 85,
    viralReason:
      "Clear B2B pricing insight that reframes ROI around measurable team hours saved rather than seat licenses.",
    startTime: 40,
    endTime: 55,
    captionStyle: "minimal_box",
    renderedVideoKey:
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
    transcriptWords: [
      { word: "Enterprise", start: 40.3, end: 41.0 },
      { word: "buyers", start: 41.0, end: 41.55 },
      { word: "do", start: 41.55, end: 41.8 },
      { word: "not", start: 41.8, end: 42.1 },
      { word: "want", start: 42.1, end: 42.45 },
      { word: "another", start: 42.45, end: 42.95 },
      { word: "dashboard.", start: 42.95, end: 43.65 },
      { word: "They", start: 44.0, end: 44.3 },
      { word: "buy", start: 44.3, end: 44.65 },
      { word: "back", start: 44.65, end: 45.05 },
      { word: "ten", start: 45.05, end: 45.4 },
      { word: "hours", start: 45.4, end: 45.85 },
      { word: "every", start: 45.85, end: 46.25 },
      { word: "single", start: 46.25, end: 46.75 },
      { word: "week.", start: 46.75, end: 47.25 },
    ],
  },
  {
    title: "How One Podcast Episode Becomes 12 Vertical Assets",
    viralScore: 79,
    viralReason:
      "Step-by-step content repurposing breakdown ideal for creator agencies and marketing leaders.",
    startTime: 65,
    endTime: 80,
    captionStyle: "hormozi_green",
    renderedVideoKey:
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoy.mp4",
    transcriptWords: [
      { word: "Record", start: 65.2, end: 65.7 },
      { word: "one", start: 65.7, end: 66.0 },
      { word: "focused", start: 66.0, end: 66.55 },
      { word: "thirty", start: 66.55, end: 67.0 },
      { word: "minute", start: 67.0, end: 67.45 },
      { word: "session,", start: 67.45, end: 68.1 },
      { word: "extract", start: 68.3, end: 68.9 },
      { word: "twelve", start: 68.9, end: 69.35 },
      { word: "sharp", start: 69.35, end: 69.85 },
      { word: "vertical", start: 69.85, end: 70.4 },
      { word: "moments,", start: 70.4, end: 71.0 },
      { word: "and", start: 71.1, end: 71.35 },
      { word: "ship", start: 71.35, end: 71.7 },
      { word: "all", start: 71.7, end: 72.0 },
      { word: "month.", start: 72.0, end: 72.6 },
    ],
  },
];
