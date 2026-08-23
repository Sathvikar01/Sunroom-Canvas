const COLORS = {
  cream: "#f7e8d4",
  amber: "#f6e4b8",
  blush: "#f2d7c4",
  mint: "#dbeedf",
  sky: "#d8f0ff",
  lilac: "#f0e2ff",
  brown: "#854e09",
  ink: "#322e2a",
  blueLine: "#346175",
  softLine: "rgba(133, 78, 9, 0.18)",
};

function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}

function note(x, y, title, body, color = COLORS.cream, options = {}) {
  return {
    id: makeId("item"),
    type: "note",
    x,
    y,
    width: options.width || 210,
    height: options.height || 150,
    color,
    title,
    body,
  };
}

function text(x, y, content, fontSize = 18, options = {}) {
  return {
    id: makeId("item"),
    type: "text",
    x,
    y,
    width: options.width || 320,
    height: options.height || Math.max(48, Math.round(fontSize * 2.8)),
    content,
    fontSize,
    color: options.color || COLORS.ink,
  };
}

function shape(x, y, width, height, shapeKind, label = "", options = {}) {
  return {
    id: makeId("item"),
    type: "shape",
    x,
    y,
    width,
    height,
    shapeKind,
    label,
    fillColor: options.fillColor,
    borderColor: options.borderColor,
    shapeVector: options.shapeVector || null,
  };
}

function arrow(x, y, width, height, shapeVector) {
  return shape(x, y, width, height, "arrow", "", {
    borderColor: COLORS.blueLine,
    fillColor: "transparent",
    shapeVector,
  });
}

function lane(x, y, width, height, label, fillColor) {
  return shape(x, y, width, height, "rectangle", label, {
    fillColor,
    borderColor: COLORS.softLine,
  });
}

function circle(x, y, size, label, fillColor = COLORS.sky) {
  return shape(x, y, size, size, "circle", label, {
    fillColor,
    borderColor: COLORS.blueLine,
  });
}

export const templateDefinitions = [
  { name: "Retrospective", category: "agile" },
  { name: "Kanban Board", category: "agile" },
  { name: "Brainstorming", category: "ideation" },
  { name: "User Journey", category: "planning" },
  { name: "Flowchart", category: "planning" },
  { name: "Blank Canvas", category: "ideation" },
];

function retrospectiveTemplate() {
  return [
    text(120, 48, "Sprint Retrospective", 34, { width: 420, color: COLORS.brown }),
    text(
      120,
      100,
      "Capture the highlights, the friction, and the one commitment we will actually carry into the next sprint.",
      18,
      {
        width: 760,
      }
    ),
    lane(90, 180, 240, 420, "Went well", COLORS.amber),
    lane(370, 180, 240, 420, "Needs attention", COLORS.blush),
    lane(650, 180, 240, 420, "Next bets", COLORS.mint),
    note(108, 250, "Team rhythm", "Standups stayed focused and blockers were raised early.", COLORS.amber, { height: 132 }),
    note(108, 400, "Quality", "The release checklist caught issues before they escaped.", COLORS.cream, { height: 132 }),
    note(388, 250, "Environment drift", "Staging config still differs from production in a few key paths.", COLORS.blush, { height: 132 }),
    note(388, 400, "Review latency", "Large PRs kept feedback loops too slow late in the sprint.", COLORS.cream, { height: 132 }),
    note(668, 250, "Preview automation", "Generate stable preview links for every board and template change.", COLORS.mint, { height: 132 }),
    note(668, 400, "Smaller slices", "Ship high-risk UI changes behind smaller, easier-to-review steps.", COLORS.sky, { height: 132 }),
    lane(250, 640, 480, 130, "Commitment for next sprint", COLORS.cream),
    note(385, 672, "Owner + due date", "Automate preview environments before the next release branch is cut.", COLORS.amber, {
      width: 210,
      height: 86,
    }),
  ];
}

function kanbanTemplate() {
  return [
    text(110, 44, "Delivery Board", 34, { width: 360, color: COLORS.brown }),
    text(
      110,
      96,
      "A cleaner starter with four lanes, visible work-in-progress, and enough seed cards to make the board feel usable immediately.",
      18,
      {
        width: 820,
      }
    ),
    lane(70, 165, 205, 560, "Backlog", COLORS.cream),
    lane(300, 165, 205, 560, "Ready", COLORS.amber),
    lane(530, 165, 205, 560, "In progress", COLORS.sky),
    lane(760, 165, 205, 560, "Done", COLORS.mint),
    note(86, 240, "Template polish", "Improve template structure and centered-open behavior.", COLORS.cream, { width: 172, height: 118 }),
    note(86, 372, "Board search", "Let people search by room code and title faster.", COLORS.lilac, { width: 172, height: 118 }),
    note(316, 240, "Cluster status UX", "Make the status summary readable at a glance.", COLORS.amber, { width: 172, height: 118 }),
    note(316, 372, "Image flow", "Reduce friction around paste, drag and placement.", COLORS.cream, { width: 172, height: 118 }),
    note(546, 240, "Grid refresh", "Match the dot field to the latest board interaction direction.", COLORS.sky, { width: 172, height: 118 }),
    note(546, 372, "Leader display", "Show only confirmed leader info, never guessed data.", COLORS.cream, { width: 172, height: 118 }),
    note(776, 240, "Docker entrypoint", "Frontend now uses one stable entrypoint for the local cluster.", COLORS.mint, { width: 172, height: 118 }),
    note(776, 372, "Recovery path", "Corrupt storage files are quarantined and rebuilt safely.", COLORS.cream, { width: 172, height: 118 }),
  ];
}

function brainstormingTemplate() {
  return [
    text(145, 44, "Idea Cluster", 34, { width: 320, color: COLORS.brown }),
    text(145, 96, "Anchor the session around one strong prompt and give every orbiting idea enough room to turn into a real thread.", 18, {
      width: 760,
    }),
    circle(405, 250, 210, "Core prompt", COLORS.sky),
    text(438, 326, "Reduce friction for first-time collaborators", 22, { width: 150, height: 96, color: COLORS.brown }),
    note(140, 170, "Invite flow", "Room code, link copy, and role choice should feel instant.", COLORS.amber, { width: 190, height: 134 }),
    note(140, 470, "Clarity", "People should know where to click next without hunting.", COLORS.cream, { width: 190, height: 134 }),
    note(410, 120, "Trust", "Connection and leader state should feel factual, not decorative.", COLORS.mint, { width: 200, height: 116 }),
    note(710, 170, "Speed", "Typing, drawing, and movement should appear live across peers.", COLORS.sky, { width: 190, height: 134 }),
    note(710, 470, "Templates", "Starter boards should look polished enough to reuse immediately.", COLORS.lilac, { width: 190, height: 134 }),
    note(410, 590, "Follow-up", "Decide which two ideas turn into implementation tracks today.", COLORS.blush, { width: 200, height: 116 }),
    arrow(322, 300, 110, 24, { startX: 0.05, startY: 0.6, endX: 0.95, endY: 0.4 }),
    arrow(590, 300, 110, 24, { startX: 0.05, startY: 0.4, endX: 0.95, endY: 0.6 }),
    arrow(470, 208, 84, 70, { startX: 0.5, startY: 0.95, endX: 0.5, endY: 0.05 }),
    arrow(470, 520, 84, 70, { startX: 0.5, startY: 0.05, endX: 0.5, endY: 0.95 }),
  ];
}

function userJourneyTemplate() {
  return [
    text(105, 46, "User Journey Map", 34, { width: 360, color: COLORS.brown }),
    text(105, 98, "A more complete starter that pairs each phase with the user's need, our response, and the moment that matters most.", 18, {
      width: 820,
    }),
    note(90, 170, "Persona", "First-time teammate joining a shared board from a link in chat.", COLORS.cream, { width: 220, height: 148 }),
    lane(340, 170, 170, 110, "Discover", COLORS.cream),
    lane(560, 170, 170, 110, "Join", COLORS.amber),
    lane(780, 170, 170, 110, "Collaborate", COLORS.sky),
    lane(1000, 170, 170, 110, "Return", COLORS.mint),
    arrow(500, 205, 48, 36, { startX: 0.08, startY: 0.5, endX: 0.92, endY: 0.5 }),
    arrow(720, 205, 48, 36, { startX: 0.08, startY: 0.5, endX: 0.92, endY: 0.5 }),
    arrow(940, 205, 48, 36, { startX: 0.08, startY: 0.5, endX: 0.92, endY: 0.5 }),
    note(340, 330, "Need", "Understand what this board is for before acting.", COLORS.cream, { width: 170, height: 136 }),
    note(560, 330, "Need", "Enter with the right permissions and no setup confusion.", COLORS.amber, { width: 170, height: 136 }),
    note(780, 330, "Need", "See other people's edits instantly and trust the state.", COLORS.sky, { width: 170, height: 136 }),
    note(1000, 330, "Need", "Reopen the board and immediately regain context.", COLORS.mint, { width: 170, height: 136 }),
    lane(340, 500, 830, 120, "Moment that matters most", COLORS.cream),
    text(392, 542, "The first ten seconds after opening the board should make the room, the status, and the next action obvious.", 20, {
      width: 720,
      height: 72,
    }),
  ];
}

function flowchartTemplate() {
  return [
    text(220, 48, "Decision Flow", 34, { width: 300, color: COLORS.brown }),
    text(220, 100, "Use this when you need an actual starter diagram, not just three floating boxes and a guess at the next step.", 18, {
      width: 760,
    }),
    circle(520, 150, 120, "Start", COLORS.cream),
    lane(470, 320, 220, 100, "Collect input", COLORS.sky),
    circle(500, 500, 160, "Ready?", COLORS.amber),
    lane(210, 710, 220, 100, "Refine", COLORS.blush),
    lane(730, 710, 220, 100, "Publish", COLORS.mint),
    circle(520, 910, 120, "Done", COLORS.cream),
    arrow(560, 270, 40, 56, { startX: 0.5, startY: 0.05, endX: 0.5, endY: 0.95 }),
    arrow(560, 420, 40, 80, { startX: 0.5, startY: 0.05, endX: 0.5, endY: 0.95 }),
    arrow(420, 620, 150, 110, { startX: 0.9, startY: 0.1, endX: 0.1, endY: 0.9 }),
    arrow(650, 620, 150, 110, { startX: 0.1, startY: 0.1, endX: 0.9, endY: 0.9 }),
    arrow(430, 810, 130, 120, { startX: 0.5, startY: 0.05, endX: 0.8, endY: 0.95 }),
    arrow(660, 810, 130, 120, { startX: 0.5, startY: 0.05, endX: 0.2, endY: 0.95 }),
    note(980, 360, "Decision rule", "If the board still leaves people guessing, it is not ready to publish.", COLORS.cream, {
      width: 220,
      height: 146,
    }),
  ];
}

export function createTemplateItems(templateName) {
  switch (templateName) {
    case "Retrospective":
      return retrospectiveTemplate();
    case "Kanban Board":
      return kanbanTemplate();
    case "Brainstorming":
      return brainstormingTemplate();
    case "User Journey":
      return userJourneyTemplate();
    case "Flowchart":
      return flowchartTemplate();
    case "Blank Canvas":
    default:
      return [];
  }
}
