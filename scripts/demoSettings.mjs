/**
 * The settings a demo panel sits in, as one object the states vary.
 *
 * The panel REPLACES its whole settings object when one of these arrives, so
 * a state that lists the three fields it cares about silently unsets every
 * other switch. That is how the microphone button would vanish on a state
 * about plan mode - and how it did, before the two settings frames here were
 * built from one base.
 */
/** For the probes and the films too, so a setting added here reaches them. A file of its own: the films go to the website, the demo does not. */
export const DEMO_SETTINGS = {
  model: 'default',
  outputStyle: 'default',
  effort: 'high',
  permissionMode: 'auto',
  sendMode: 'steer',
  compactWindow: 'auto',
  liveView: 'one',
  planFirst: false,
  showActivity: true,
  planning: true,
  showCost: true,
  showTokens: true,
  showContext: true,
  showPlanLimits: false,
  expandTools: false,
  workWindow: true,
  microphone: false,
  terminals: true,
  filePreviews: true,
  showRemote: true,
  showPlace: true,
  promptSuggestions: true,
  subagentProgress: true,
  codeMode: false,
  agentTeams: false,
};
