function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}

function note(x, y, title, body, color = "#f7e8d4") {
  return {
    id: makeId("item"),
    type: "note",
    x,
    y,
    width: 220,
    height: 180,
    color,
    title,
    body,
  };
}

function text(x, y, content, fontSize = 18) {
  return {
    id: makeId("item"),
    type: "text",
    x,
    y,
    width: 240,
    height: 80,
    content,
    fontSize,
  };
}

function shape(x, y, width, height, shapeKind, label = "") {
  return {
    id: makeId("item"),
    type: "shape",
    x,
    y,
    width,
    height,
    shapeKind,
    label,
  };
}

export const templateDefinitions = [
  { name: "Retrospective", category: "agile" },
  { name: "Kanban Board", category: "agile" },
  { name: "Brainstorming", category: "ideation" },
  { name: "User Journey", category: "planning" },
  { name: "Flowchart", category: "planning" },
  { name: "Blank Canvas", category: "ideation" },
];

export function createTemplateItems(templateName) {
  switch (templateName) {
    case "Retrospective":
      return [
        text(120, 40, "Sprint Retro", 28),
        note(80, 140, "Went well", "Shipping velocity improved\nand QA churn dropped.", "#f6e4b8"),
        note(360, 140, "Blocked us", "Staging drifted away\nfrom production again.", "#f2d7c4"),
        note(640, 140, "Next sprint", "Automate previews and\ntrim handoff latency.", "#dbeedf"),
      ];
    case "Kanban Board":
      return [
        text(120, 36, "Kanban Board", 28),
        shape(80, 120, 220, 420, "rectangle", "Backlog"),
        shape(340, 120, 220, 420, "rectangle", "In Progress"),
        shape(600, 120, 220, 420, "rectangle", "Done"),
        note(100, 180, "Polish dashboard", "Status panel and room link state.", "#f6e4b8"),
        note(360, 210, "Replica probes", "Surface leader and quorum health.", "#f7e8d4"),
        note(620, 180, "Join flow", "Code join now validated by server.", "#dbeedf"),
      ];
    case "Brainstorming":
      return [
        text(120, 36, "Brainstorming", 28),
        note(160, 140, "Idea 1", "LAN-friendly whiteboard hosting.", "#f6e4b8"),
        note(420, 100, "Idea 2", "Replica dashboard with leader badge.", "#f7e8d4"),
        note(700, 220, "Idea 3", "Real-time board templates.", "#dbeedf"),
        shape(460, 300, 180, 120, "circle", "Theme"),
        shape(250, 250, 140, 10, "line", ""),
        shape(610, 250, 140, 10, "line", ""),
      ];
    case "User Journey":
      return [
        text(120, 40, "User Journey", 28),
        shape(100, 180, 170, 90, "rectangle", "Discover"),
        shape(340, 180, 170, 90, "rectangle", "Create"),
        shape(580, 180, 170, 90, "rectangle", "Share"),
        shape(220, 214, 110, 8, "arrow", ""),
        shape(460, 214, 110, 8, "arrow", ""),
        note(100, 320, "Entry", "User lands on the dashboard.", "#f7e8d4"),
        note(340, 320, "Activation", "Board gets a real room code.", "#f6e4b8"),
        note(580, 320, "Collaboration", "Teammate joins from the shared link.", "#dbeedf"),
      ];
    case "Flowchart":
      return [
        text(120, 40, "Flowchart", 28),
        shape(150, 140, 180, 90, "rectangle", "Client"),
        shape(430, 140, 180, 90, "rectangle", "Leader Node"),
        shape(710, 140, 180, 90, "rectangle", "Followers"),
        shape(315, 184, 95, 8, "arrow", ""),
        shape(595, 184, 95, 8, "arrow", ""),
        note(420, 310, "Commit path", "Writes broadcast after majority ack.", "#f6e4b8"),
      ];
    case "Blank Canvas":
    default:
      return [];
  }
}
