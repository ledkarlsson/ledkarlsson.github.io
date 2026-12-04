export const drawioEditorConfig = {
  defaultPageVisible: false,
  preserveViewState: true,
  css: `
    .geTabContainer > :not(:last-child),
    .gePageTab,
    .geFooterContainer .gePageTab {
      display: none !important;
    }
  `
};

export function suppressContextMenuAfterMapPan(frame) {
  const document = frame.ownerDocument;
  let rightButtonLeftFrame = false;

  // The host can see the pointer leave the iframe, but not the press inside it.
  frame.addEventListener("pointerout", (event) => {
    rightButtonLeftFrame = (event.buttons & 2) !== 0;
  });

  document.addEventListener("pointerdown", () => {
    rightButtonLeftFrame = false;
  }, true);

  document.addEventListener("contextmenu", (event) => {
    if (rightButtonLeftFrame && event.button === 2) {
      rightButtonLeftFrame = false;
      event.preventDefault();
    }
  });
}

export function ensureDrawioPageIds(xml) {
  const documentXml = new DOMParser().parseFromString(xml, "application/xml");
  let file = documentXml.documentElement;

  // draw.io merges by page ID. A bare model gets a new ID each time it is read.
  if (file.tagName === "mxGraphModel") {
    const model = file;
    file = documentXml.createElement("mxfile");
    const page = documentXml.createElement("diagram");
    page.setAttribute("name", "Page-1");
    documentXml.replaceChild(file, model);
    file.appendChild(page).appendChild(model);
  } else if (file.tagName !== "mxfile") {
    return xml;
  }

  const pages = Array.from(file.children).filter((child) => child.tagName === "diagram");
  const ids = new Set(pages.map((page) => page.getAttribute("id")));
  if (!ids.has(null) && !ids.has("")) {
    return xml;
  }

  let nextId = 1;
  for (const page of pages) {
    if (page.getAttribute("id")) continue;

    let id;
    do {
      id = `kartgenerator-page-${nextId++}`;
    } while (ids.has(id));
    ids.add(id);
    page.setAttribute("id", id);
  }

  return new XMLSerializer().serializeToString(documentXml);
}

export function postDrawioMessage(frame, message, targetOrigin = "https://embed.diagrams.net") {
  frame.contentWindow.postMessage(JSON.stringify(message), targetOrigin);
}

export function loadDrawioXml(frame, xml, options = {}) {
  postDrawioMessage(frame, {
    action: options.keepZoom ? "merge" : "load",
    xml,
    autosave: options.autosave ? 1 : 0,
    modified: 0
  });
}

export function loadDrawioXmlWhenVisible(frame, xml, options = {}) {
  const {
    attemptsLeft = 12,
    requestFrame = requestAnimationFrame
  } = options;
  const hasSize = frame.offsetWidth > 0 && frame.offsetHeight > 0;

  if (!hasSize && attemptsLeft > 0) {
    requestFrame(() => loadDrawioXmlWhenVisible(frame, xml, {
      ...options,
      attemptsLeft: attemptsLeft - 1
    }));
    return;
  }

  requestFrame(() => {
    requestFrame(() => {
      loadDrawioXml(frame, xml, options);
    });
  });
}

export function exportDrawioPng(frame, xml) {
  postDrawioMessage(frame, {
    action: "export",
    format: "png",
    xml,
    scale: 1,
    border: 8,
    bg: "#ffffff",
    background: "#ffffff"
  });
}

export function handleDrawioMessage(event, { frame, pendingXml, onConfigure, onInit, onSave, onExport }) {
  if (event.origin !== "https://embed.diagrams.net") {
    return false;
  }

  let message;

  try {
    message = JSON.parse(event.data);
  } catch (error) {
    return false;
  }

  if (event.source !== frame.contentWindow) {
    return false;
  }

  if (message.event === "configure") {
    onConfigure(event.origin);
    return true;
  }

  if (message.event === "init" && pendingXml) {
    onInit(pendingXml);
    return true;
  }

  if (typeof message.xml === "string" && ["autosave", "save"].includes(message.event)) {
    onSave(message.xml);
    return true;
  }

  if (message.event === "export" && typeof message.data === "string" && message.data.startsWith("data:image/png")) {
    onExport(message.data);
    return true;
  }

  return false;
}
