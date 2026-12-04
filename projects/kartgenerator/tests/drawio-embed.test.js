import { describe, expect, it, vi } from "vitest";
import {
  ensureDrawioPageIds,
  exportDrawioPng,
  handleDrawioMessage,
  loadDrawioXml,
  loadDrawioXmlWhenVisible,
  postDrawioMessage,
  suppressContextMenuAfterMapPan
} from "../assets/js/drawio-embed.js";

describe("suppressContextMenuAfterMapPan", () => {
  function setUpFrame() {
    const host = document.implementation.createHTMLDocument();
    const frame = host.createElement("iframe");
    host.body.append(frame);
    suppressContextMenuAfterMapPan(frame);
    return { frame, outside: host.body };
  }

  function dispatchMouseEvent(target, type, options) {
    return target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...options }));
  }

  it("suppresses the menu when a right-button drag ends outside the map", () => {
    const { frame, outside } = setUpFrame();
    dispatchMouseEvent(frame, "pointerout", { buttons: 2 });
    dispatchMouseEvent(outside, "pointerup", { button: 2 });

    expect(dispatchMouseEvent(outside, "contextmenu", { button: 2 })).toBe(false);
    expect(dispatchMouseEvent(outside, "contextmenu", { button: 2 })).toBe(true);
  });

  it("allows a new right click on the page even after a drag has left the map", () => {
    const { frame, outside } = setUpFrame();
    dispatchMouseEvent(frame, "pointerout", { buttons: 2 });
    dispatchMouseEvent(outside, "pointerdown", { button: 2, buttons: 2 });

    expect(dispatchMouseEvent(outside, "contextmenu", { button: 2 })).toBe(true);
  });
});

describe("ensureDrawioPageIds", () => {
  it("wraps a bare model with a stable page ID for subsequent merges", () => {
    const model = '<mxGraphModel><root><mxCell id="1" value="12"/></root></mxGraphModel>';
    const xml = ensureDrawioPageIds(model);
    const updatedXml = ensureDrawioPageIds(model.replace('value="12"', 'value="Test Person"'));
    const parser = new DOMParser();
    const page = parser.parseFromString(xml, "application/xml").querySelector("mxfile > diagram");
    const updatedPage = parser.parseFromString(updatedXml, "application/xml").querySelector("mxfile > diagram");

    expect(page.getAttribute("id")).toBeTruthy();
    expect(updatedPage.getAttribute("id")).toBe(page.getAttribute("id"));
    expect(updatedPage.querySelector("mxGraphModel mxCell").getAttribute("value")).toBe("Test Person");
    expect(ensureDrawioPageIds(xml)).toBe(xml);
  });

  it("preserves existing IDs and assigns distinct IDs to pages that lack them", () => {
    const xml = '<mxfile><diagram id="kartgenerator-page-1"/><diagram/><diagram id=""/></mxfile>';
    const documentXml = new DOMParser().parseFromString(ensureDrawioPageIds(xml), "application/xml");
    const ids = Array.from(documentXml.querySelectorAll("diagram"), (page) => page.getAttribute("id"));

    expect(ids[0]).toBe("kartgenerator-page-1");
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(3);
  });
});

function createFrame() {
  return {
    contentWindow: {
      postMessage: vi.fn()
    },
    offsetWidth: 100,
    offsetHeight: 80
  };
}

describe("postDrawioMessage", () => {
  it("serializes messages to the draw.io iframe", () => {
    const frame = createFrame();

    postDrawioMessage(frame, { action: "configure" }, "https://app.diagrams.net");

    expect(frame.contentWindow.postMessage).toHaveBeenCalledWith('{"action":"configure"}', "https://app.diagrams.net");
  });
});

describe("loadDrawioXml", () => {
  it("loads XML with autosave enabled", () => {
    const frame = createFrame();

    loadDrawioXml(frame, "<mxfile />", { autosave: true });

    expect(JSON.parse(frame.contentWindow.postMessage.mock.calls[0][0])).toEqual({
      action: "load",
      xml: "<mxfile />",
      autosave: 1,
      modified: 0
    });
  });

  it("merges XML when keeping zoom", () => {
    const frame = createFrame();

    loadDrawioXml(frame, "<mxfile />", { keepZoom: true });

    expect(JSON.parse(frame.contentWindow.postMessage.mock.calls[0][0]).action).toBe("merge");
  });
});

describe("loadDrawioXmlWhenVisible", () => {
  it("waits until the iframe has size before loading XML", () => {
    const frame = createFrame();
    const callbacks = [];
    const requestFrame = (callback) => callbacks.push(callback);

    frame.offsetWidth = 0;
    frame.offsetHeight = 0;
    loadDrawioXmlWhenVisible(frame, "<hidden />", { attemptsLeft: 1, requestFrame });
    expect(frame.contentWindow.postMessage).not.toHaveBeenCalled();

    frame.offsetWidth = 100;
    frame.offsetHeight = 80;
    callbacks.shift()();
    callbacks.shift()();
    callbacks.shift()();

    expect(JSON.parse(frame.contentWindow.postMessage.mock.calls[0][0]).xml).toBe("<hidden />");
  });
});

describe("exportDrawioPng", () => {
  it("requests PNG export with a white background", () => {
    const frame = createFrame();

    exportDrawioPng(frame, "<mxfile />");

    expect(JSON.parse(frame.contentWindow.postMessage.mock.calls[0][0])).toEqual({
      action: "export",
      format: "png",
      xml: "<mxfile />",
      scale: 1,
      border: 8,
      bg: "#ffffff",
      background: "#ffffff"
    });
  });
});

describe("handleDrawioMessage", () => {
  it("ignores messages outside diagrams.net", () => {
    const frame = createFrame();
    const onSave = vi.fn();

    const handled = handleDrawioMessage({
      origin: "https://example.com",
      source: frame.contentWindow,
      data: JSON.stringify({ event: "save", xml: "<mxfile />" })
    }, {
      frame,
      pendingXml: "",
      onConfigure: () => {},
      onInit: () => {},
      onSave,
      onExport: () => {}
    });

    expect(handled).toBe(false);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("routes configure, init, save and export events", () => {
    const frame = createFrame();
    const calls = [];
    const handlers = {
      frame,
      pendingXml: "<pending />",
      onConfigure: (origin) => calls.push(["configure", origin]),
      onInit: (xml) => calls.push(["init", xml]),
      onSave: (xml) => calls.push(["save", xml]),
      onExport: (dataUrl) => calls.push(["export", dataUrl])
    };

    [
      { event: "configure" },
      { event: "init" },
      { event: "autosave", xml: "<saved />" },
      { event: "export", data: "data:image/png;base64,abc" }
    ].forEach((message) => {
      expect(handleDrawioMessage({
        origin: "https://embed.diagrams.net",
        source: frame.contentWindow,
        data: JSON.stringify(message)
      }, handlers)).toBe(true);
    });

    expect(calls).toEqual([
      ["configure", "https://embed.diagrams.net"],
      ["init", "<pending />"],
      ["save", "<saved />"],
      ["export", "data:image/png;base64,abc"]
    ]);
  });
});
