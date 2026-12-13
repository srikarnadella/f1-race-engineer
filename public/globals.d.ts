// What the dashboard's scripts put on window, for the type check only (npm run typecheck).
interface Window {
  RaceWidgets: any;
  RaceAsk: any;
  RaceVoice: any;
  RaceShare: any;
  SpeechRecognition?: any;
  webkitSpeechRecognition?: any;
  RaceDebrief: any;
  Spread: any;
  RaceTuning?: { drawMinMs: number };
  RaceDesktop?: any;
  // Only in the website's app demo (demo/?app): public/demo-bridge.js.
  RaceDemoApp?: { appDemoKey(pathname: string, params: URLSearchParams): string | null };
  // Only in the recorded demo website: src/analysis/racePlan.js, loaded from demo-data/race-plan.js.
  RacePlan?: any;
  // Only in the desktop app window (desktop/preload.js).
  undercut?: any;
}
