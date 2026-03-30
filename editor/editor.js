// ── State ──────────────────────────────────────────────
let objects = [];
let undoStack = [];
let currentTool = "move";
let selectedObjs = [];
let hoveredObj = null;
let actionState = 'none'; // 'none', 'moving', 'resizing', 'marquee'
let dragOffX = 0, dragOffY = 0;
let initialGroupBBox = null;
let initialObjData = [];
let resizeHandle = null;
let marqueeStart = null;

let panX = 0, panY = 0;
let zoom = 1; // Add zoom state
let isPanning = false;
let spaceDown = false; // Space to pan toggle
let panStartX = 0, panStartY = 0;
let panStartPanX = 0, panStartPanY = 0;

// Pen & Arrow
let currentStroke = null;
let currentArrow = null;

// Selection rect
let selRect = null;
let selStart = null;

// Text editing
let textInput = null;
let editingObj = null;

// Canvas
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const viewport = document.getElementById("viewport");

const BG_COLOR = "#b0b0b0"; // gray background

// ── Init ───────────────────────────────────────────────
function resizeCanvas() {
  canvas.width = viewport.clientWidth;
  canvas.height = viewport.clientHeight;
  render();
}
window.addEventListener("resize", resizeCanvas);
resizeCanvas();

// Load steps from background
chrome.runtime.sendMessage({ type: "GET_STEPS" }, (response) => {
  if (!response || !response.steps || response.steps.length === 0) {
    setStatus("No steps recorded");
    return;
  }
  loadSteps(response.steps);
});

async function loadSteps(steps) {
  setStatus("Loading " + steps.length + " steps...");

  const MARGIN = 40;
  const GAP = 30;
  const MAX_W = 520;
  let cursorY = MARGIN;

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const resp = await fetch(s.screenshotDataUrl);
    const blob = await resp.blob();
    const bmp = await createImageBitmap(blob);

    const scale = Math.min(MAX_W / bmp.width, 1);
    const w = bmp.width * scale;
    const h = bmp.height * scale;

    // Step label (editable text)
    objects.push({
      id: uid(),
      type: "label",
      x: MARGIN,
      y: cursorY,
      text: "Step " + (i + 1) + ": " + s.description,
      fontSize: 15,
      fontWeight: "bold",
      color: "#1a1a2e",
      bgColor: "#e94560",
      badgeNum: i + 1
    });
    cursorY += 32;

    // Screenshot
    objects.push({
      id: uid(),
      type: "screenshot",
      x: MARGIN,
      y: cursorY,
      w, h,
      bitmap: bmp
    });

    // Click highlight circle
    const circleScale = w / s.viewportWidth;
    objects.push({
      id: uid(),
      type: "circle",
      x: MARGIN + s.clickX * circleScale,
      y: cursorY + s.clickY * circleScale,
      radius: 22,
      color: "#e94560",
      strokeWidth: 3
    });

    cursorY += h + GAP;
  }

  pushUndo();
  render();
  setStatus(steps.length + " steps loaded — move, edit, draw, then export");
}

let _uid = 0;
function uid() { return "obj_" + (++_uid); }

// ── Render ─────────────────────────────────────────────
function render() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Gray background
  ctx.fillStyle = BG_COLOR;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(panX, panY);
  ctx.scale(zoom, zoom); // Apply zoom after pan

  for (const obj of objects) {
    drawObj(ctx, obj, false);
  }

  // Hover outline
  if (hoveredObj && !selectedObjs.includes(hoveredObj) && currentTool === "move") {
    const bb = getBBox(hoveredObj);
    ctx.strokeStyle = "rgba(77,171,247,0.5)";
    ctx.lineWidth = 1.5 / zoom;
    ctx.setLineDash([4 / zoom, 3 / zoom]);
    ctx.strokeRect(bb.x - 2, bb.y - 2, bb.w + 4, bb.h + 4);
    ctx.setLineDash([]);
  }

  // Selection outline
  if (selectedObjs.length > 0) {
    const bb = getGroupBBox(selectedObjs);
    ctx.strokeStyle = "#4dabf7";
    ctx.lineWidth = 2 / zoom;
    ctx.setLineDash([5 / zoom, 3 / zoom]);
    ctx.strokeRect(bb.x - 4, bb.y - 4, bb.w + 8, bb.h + 8);
    ctx.setLineDash([]);
    // Corner handles
    const hs = 6 / zoom;
    const offset = 4 / zoom;
    ctx.fillStyle = "#4dabf7";
    for (const [cx, cy] of [
      [bb.x, bb.y], 
      [bb.x + bb.w, bb.y], 
      [bb.x, bb.y + bb.h], 
      [bb.x + bb.w, bb.y + bb.h]
    ]) {
      const hx = cx === bb.x ? cx - hs / 2 - offset : cx - hs / 2 + offset;
      const hy = cy === bb.y ? cy - hs / 2 - offset : cy - hs / 2 + offset;
      ctx.fillRect(hx, hy, hs, hs);
    }
  }

  // Selection rectangle (marquee or export area)
  if (selRect && (currentTool === 'select' || actionState === 'marquee')) {
    ctx.strokeStyle = "#4dabf7";
    ctx.lineWidth = 2 / zoom;
    ctx.setLineDash([6 / zoom, 3 / zoom]);
    ctx.strokeRect(selRect.x, selRect.y, selRect.w, selRect.h);
    ctx.fillStyle = "rgba(77, 171, 247, 0.06)";
    ctx.fillRect(selRect.x, selRect.y, selRect.w, selRect.h);
    ctx.setLineDash([]);
  }

  ctx.restore();
}

function drawObj(c, obj, forExport) {
  switch (obj.type) {
    case "screenshot":
      if (obj.bitmap) {
        c.drawImage(obj.bitmap, obj.x, obj.y, obj.w, obj.h);
        // subtle shadow
        if (!forExport) {
          c.shadowColor = "rgba(0,0,0,0.2)";
          c.shadowBlur = 8;
          c.shadowOffsetY = 2;
          c.strokeStyle = "#666";
          c.lineWidth = 1;
          c.strokeRect(obj.x, obj.y, obj.w, obj.h);
          c.shadowColor = "transparent";
          c.shadowBlur = 0;
          c.shadowOffsetY = 0;
        }
      }
      break;

    case "circle":
      c.beginPath();
      c.arc(obj.x, obj.y, obj.radius, 0, Math.PI * 2);
      c.fillStyle = hexToRgba(obj.color, 0.18);
      c.fill();
      c.strokeStyle = obj.color;
      c.lineWidth = obj.strokeWidth || 3;
      c.stroke();
      // Small inner dot
      c.beginPath();
      c.arc(obj.x, obj.y, 4, 0, Math.PI * 2);
      c.fillStyle = obj.color;
      c.fill();
      break;

    case "label": {
      const pad = 6;
      const h = obj.fontSize + pad * 2;
      // Text only, no badge
      c.fillStyle = obj.color || "#1a1a2e";
      c.font = `${obj.fontWeight || "normal"} ${obj.fontSize}px sans-serif`;
      c.textBaseline = "middle";
      c.fillText(obj.text, obj.x, obj.y + h / 2);
      break;
    }

    case "text": {
      c.fillStyle = obj.color || "#000";
      c.font = `${obj.fontWeight || "normal"} ${obj.fontSize}px sans-serif`;
      c.textBaseline = "top";
      const lines = (obj.text || "").split("\n");
      for (let i = 0; i < lines.length; i++) {
        c.fillText(lines[i], obj.x, obj.y + i * obj.fontSize * 1.3);
      }
      break;
    }

    case "stroke":
      if (obj.points.length < 2) break;
      c.beginPath();
      c.moveTo(obj.points[0].x, obj.points[0].y);
      for (let i = 1; i < obj.points.length; i++) c.lineTo(obj.points[i].x, obj.points[i].y);
      c.strokeStyle = obj.color;
      c.lineWidth = obj.lineWidth;
      c.lineCap = "round";
      c.lineJoin = "round";
      c.stroke();
      break;

    case "arrow":
      c.beginPath();
      c.moveTo(obj.startX, obj.startY);
      c.lineTo(obj.endX, obj.endY);
      c.strokeStyle = obj.color;
      c.lineWidth = obj.lineWidth;
      c.lineCap = "round";
      c.lineJoin = "round";
      c.stroke();
      
      const headlen = 12 + obj.lineWidth;
      const angle = Math.atan2(obj.endY - obj.startY, obj.endX - obj.startX);
      c.beginPath();
      c.moveTo(obj.endX, obj.endY);
      c.lineTo(obj.endX - headlen * Math.cos(angle - Math.PI / 6), obj.endY - headlen * Math.sin(angle - Math.PI / 6));
      c.moveTo(obj.endX, obj.endY);
      c.lineTo(obj.endX - headlen * Math.cos(angle + Math.PI / 6), obj.endY - headlen * Math.sin(angle + Math.PI / 6));
      c.stroke();
      break;
  }
}

// ── Bounding boxes ─────────────────────────────────────
function getBBox(obj) {
  switch (obj.type) {
    case "screenshot":
      return { x: obj.x, y: obj.y, w: obj.w, h: obj.h };
    case "circle":
      return { x: obj.x - obj.radius, y: obj.y - obj.radius, w: obj.radius * 2, h: obj.radius * 2 };
    case "label": {
      const h = obj.fontSize + 12;
      ctx.font = `${obj.fontWeight || "normal"} ${obj.fontSize}px sans-serif`;
      const tw = ctx.measureText(obj.text).width;
      return { x: obj.x, y: obj.y, w: tw, h };
    }
    case "text": {
      ctx.font = `${obj.fontWeight || "normal"} ${obj.fontSize}px sans-serif`;
      const lines = (obj.text || "").split("\n");
      const maxW = Math.max(20, ...lines.map(l => ctx.measureText(l).width));
      return { x: obj.x, y: obj.y, w: maxW, h: Math.max(obj.fontSize, lines.length * obj.fontSize * 1.3) };
    }
    case "stroke": {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of obj.points) {
        x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
        x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
      }
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    case "arrow": {
      return {
        x: Math.min(obj.startX, obj.endX) - obj.lineWidth,
        y: Math.min(obj.startY, obj.endY) - obj.lineWidth,
        w: Math.abs(obj.startX - obj.endX) + obj.lineWidth * 2,
        h: Math.abs(obj.startY - obj.endY) + obj.lineWidth * 2
      };
    }
  }
  return { x: 0, y: 0, w: 0, h: 0 };
}

// ── Hit test ───────────────────────────────────────────
function getGroupBBox(objs) {
  if (!objs || objs.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const obj of objs) {
    const bb = getBBox(obj);
    x0 = Math.min(x0, bb.x);
    y0 = Math.min(y0, bb.y);
    x1 = Math.max(x1, bb.x + bb.w);
    y1 = Math.max(y1, bb.y + bb.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function hitTestHandle(mx, my) {
  if (selectedObjs.length === 0) return null;
  const bb = getGroupBBox(selectedObjs);
  const hs = 6 / zoom;
  const offset = 4 / zoom;
  const handles = [
    { handle: 'nw', x: bb.x - hs / 2 - offset, y: bb.y - hs / 2 - offset },
    { handle: 'ne', x: bb.x + bb.w - hs / 2 + offset, y: bb.y - hs / 2 - offset },
    { handle: 'sw', x: bb.x - hs / 2 - offset, y: bb.y + bb.h - hs / 2 + offset },
    { handle: 'se', x: bb.x + bb.w - hs / 2 + offset, y: bb.y + bb.h - hs / 2 + offset },
  ];
  
  const pad = 4 / zoom;
  for (const h of handles) {
    if (mx >= h.x - pad && mx <= h.x + hs + pad && my >= h.y - pad && my <= h.y + hs + pad) {
      return h.handle;
    }
  }
  return null;
}

function hitTest(mx, my) {
  for (let i = objects.length - 1; i >= 0; i--) {
    const bb = getBBox(objects[i]);
    const pad = objects[i].type === "circle" ? 6 : 3;
    if (mx >= bb.x - pad && mx <= bb.x + bb.w + pad && my >= bb.y - pad && my <= bb.y + bb.h + pad) {
      return objects[i];
    }
  }
  return null;
}

// ── Resizing ─────────────────────────────────────────────
function applyResize(handle, mx, my) {
  const iB = initialGroupBBox;
  if (!iB || iB.w === 0 || iB.h === 0) return;
  
  let newW = iB.w;
  let newH = iB.h;
  let originX = iB.x;
  let originY = iB.y;
  
  if (handle === 'se') {
    newW = mx - iB.x;
    newH = my - iB.y;
  } else if (handle === 'sw') {
    newW = (iB.x + iB.w) - mx;
    newH = my - iB.y;
    originX = iB.x + iB.w;
  } else if (handle === 'ne') {
    newW = mx - iB.x;
    newH = (iB.y + iB.h) - my;
    originY = iB.y + iB.h;
  } else if (handle === 'nw') {
    newW = (iB.x + iB.w) - mx;
    newH = (iB.y + iB.h) - my;
    originX = iB.x + iB.w;
    originY = iB.y + iB.h;
  }
  
  // Strict proportional scaling relative to drag distance
  // Use maximum scale ratio to feel responsive to mouse movement
  const scaleX = newW / iB.w;
  const scaleY = newH / iB.h;
  // use Math.abs in case they invert the box, or prevent inversion:
  let scale = Math.max(0.01, Math.max(Math.abs(scaleX), Math.abs(scaleY)));
  
  for (let i = 0; i < selectedObjs.length; i++) {
    const obj = selectedObjs[i];
    const initial = initialObjData[i];
    
    // Position
    const dx = initial.x - originX;
    const dy = initial.y - originY;
    obj.x = originX + dx * scale;
    obj.y = originY + dy * scale;
    
    // Sizes
    if (obj.type === 'screenshot') {
      obj.w = Math.max(1, initial.w * scale);
      obj.h = Math.max(1, initial.h * scale);
    } else if (obj.type === 'circle') {
      obj.radius = Math.max(1, initial.radius * scale);
      obj.strokeWidth = Math.max(1, (initial.strokeWidth || 3) * scale);
    } else if (obj.type === 'label' || obj.type === 'text') {
      obj.fontSize = Math.max(4, initial.fontSize * scale);
    } else if (obj.type === 'stroke') {
      obj.lineWidth = Math.max(1, initial.lineWidth * scale);
      for (let j = 0; j < initial.points.length; j++) {
        const pdx = initial.points[j].x - originX;
        const pdy = initial.points[j].y - originY;
        obj.points[j].x = originX + pdx * scale;
        obj.points[j].y = originY + pdy * scale;
      }
    } else if (obj.type === 'arrow') {
      obj.lineWidth = Math.max(1, initial.lineWidth * scale);
      obj.startX = originX + (initial.startX - originX) * scale;
      obj.startY = originY + (initial.startY - originY) * scale;
      obj.endX = originX + (initial.endX - originX) * scale;
      obj.endY = originY + (initial.endY - originY) * scale;
    }
  }
}

// ── Mouse ──────────────────────────────────────────────
function canvasXY(e) {
  const r = canvas.getBoundingClientRect();
  return { 
    x: (e.clientX - r.left - panX) / zoom, 
    y: (e.clientY - r.top - panY) / zoom 
  };
}

canvas.addEventListener("mousedown", (e) => {
  hideContextMenu();
  const { x, y } = canvasXY(e);

  // Middle-click or Spacebar pan
  if (e.button === 1 || (e.button === 0 && spaceDown)) {
    isPanning = true;
    panStartX = e.clientX; panStartY = e.clientY;
    panStartPanX = panX; panStartPanY = panY;
    canvas.style.cursor = "grabbing";
    return;
  }
  if (e.button !== 0) return;

  switch (currentTool) {
    case "move": {
      // 1. Check handles
      const handle = hitTestHandle(x, y);
      if (handle) {
        actionState = 'resizing';
        resizeHandle = handle;
        initialGroupBBox = getGroupBBox(selectedObjs);
        initialObjData = selectedObjs.map(o => JSON.parse(JSON.stringify(o, (k,v) => k === 'bitmap' ? undefined : v)));
        render();
        return;
      }

      // 2. Check group hit (dragging inside group bounds)
      const bb = getGroupBBox(selectedObjs);
      if (bb && x >= bb.x && x <= bb.x + bb.w && y >= bb.y && y <= bb.y + bb.h) {
        actionState = 'moving';
        dragOffX = x;
        dragOffY = y;
        initialObjData = selectedObjs.map(o => ({ id: o.id, x: o.x, y: o.y, points: o.points ? o.points.map(p=>({...p})) : null }));
        render();
        return;
      }

      // 3. New hit test
      const hit = hitTest(x, y);
      if (hit) {
        if (e.shiftKey) {
          if (selectedObjs.includes(hit)) {
            selectedObjs = selectedObjs.filter(o => o !== hit);
          } else {
            selectedObjs.push(hit);
          }
        } else {
          selectedObjs = [hit];
        }
        actionState = 'moving';
        dragOffX = x;
        dragOffY = y;
        initialObjData = selectedObjs.map(o => ({ id: o.id, x: o.x, y: o.y, points: o.points ? o.points.map(p=>({...p})) : null }));
      } else {
        if (!e.shiftKey) selectedObjs = [];
        // 4. Start marquee!
        actionState = 'marquee';
        marqueeStart = { x, y };
        selRect = { x, y, w: 0, h: 0 };
      }
      render();
      break;
    }
    case "pen": {
      currentStroke = {
        id: uid(),
        type: "stroke",
        points: [{ x, y }],
        color: document.getElementById("pen-color").value,
        lineWidth: parseInt(document.getElementById("pen-size").value)
      };
      break;
    }
    case "arrow": {
      currentArrow = {
        id: uid(),
        type: "arrow",
        startX: x, startY: y,
        endX: x, endY: y,
        color: document.getElementById("pen-color").value,
        lineWidth: parseInt(document.getElementById("pen-size").value) + 1
      };
      break;
    }
    case "text": {
      const hit = hitTest(x, y);
      if (hit && (hit.type === "text" || hit.type === "label")) {
        openTextEditor(hit);
      } else {
        const obj = {
          id: uid(),
          type: "text",
          x, y,
          text: "Text",
          fontSize: parseInt(document.getElementById("font-size").value),
          fontWeight: "normal",
          color: document.getElementById("pen-color").value
        };
        objects.push(obj);
        pushUndo();
        selectedObj = obj;
        render();
        openTextEditor(obj);
      }
      break;
    }
    case "select": {
      selStart = { x, y };
      selRect = { x, y, w: 0, h: 0 };
      break;
    }
  }
});

canvas.addEventListener("mousemove", (e) => {
  const { x, y } = canvasXY(e);

  if (isPanning) {
    panX = panStartPanX + (e.clientX - panStartX);
    panY = panStartPanY + (e.clientY - panStartY);
    render();
    return;
  }

  // Hover detection
  if (currentTool === "move" && actionState === 'none' && !spaceDown) {
    const handle = hitTestHandle(x, y);
    if (handle) {
      canvas.style.cursor = (handle === 'nw' || handle === 'se') ? 'nwse-resize' : 'nesw-resize';
      if (hoveredObj) { hoveredObj = null; render(); }
    } else {
      const bb = getGroupBBox(selectedObjs);
      if (bb && x >= bb.x && x <= bb.x + bb.w && y >= bb.y && y <= bb.y + bb.h) {
        canvas.style.cursor = 'move';
        if (hoveredObj) { hoveredObj = null; render(); }
      } else {
        const h = hitTest(x, y);
        if (h !== hoveredObj) { hoveredObj = h; render(); }
        canvas.style.cursor = h ? "move" : "default";
      }
    }
  }

  if (currentTool === "move" && actionState === 'moving') {
    canvas.style.cursor = 'move';
    const dx = x - dragOffX;
    const dy = y - dragOffY;
    for (let i = 0; i < selectedObjs.length; i++) {
      const obj = selectedObjs[i];
      const initial = initialObjData[i];
      obj.x = initial.x + dx;
      obj.y = initial.y + dy;
      if (obj.points && initial.points) {
        for (let j = 0; j < initial.points.length; j++) {
          obj.points[j].x = initial.points[j].x + dx;
          obj.points[j].y = initial.points[j].y + dy;
        }
      }
    }
    render();
  }

  if (currentTool === "move" && actionState === 'resizing') {
    applyResize(resizeHandle, x, y);
    render();
  }
  
  if (currentTool === "move" && actionState === 'marquee' && marqueeStart) {
    selRect = {
      x: Math.min(marqueeStart.x, x),
      y: Math.min(marqueeStart.y, y),
      w: Math.abs(x - marqueeStart.x),
      h: Math.abs(y - marqueeStart.y)
    };
    render();
  }

  if (currentTool === "pen" && currentStroke) {
    currentStroke.points.push({ x, y });
    render();
    // Live preview
    ctx.save();
    ctx.translate(panX, panY);
    ctx.scale(zoom, zoom);
    ctx.beginPath();
    ctx.moveTo(currentStroke.points[0].x, currentStroke.points[0].y);
    for (const p of currentStroke.points) ctx.lineTo(p.x, p.y);
    ctx.strokeStyle = currentStroke.color;
    ctx.lineWidth = currentStroke.lineWidth;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();
  }

  if (currentTool === "arrow" && currentArrow) {
    currentArrow.endX = x;
    currentArrow.endY = y;
    render();
    
    // Live preview
    ctx.save();
    ctx.translate(panX, panY);
    ctx.scale(zoom, zoom);
    drawObj(ctx, currentArrow, false);
    ctx.restore();
  }

  if (currentTool === "select" && selStart) {
    selRect = {
      x: Math.min(selStart.x, x),
      y: Math.min(selStart.y, y),
      w: Math.abs(x - selStart.x),
      h: Math.abs(y - selStart.y)
    };
    render();
  }
});

canvas.addEventListener("mouseup", () => {
  if (isPanning) {
    isPanning = false;
    canvas.style.cursor = spaceDown ? "grab" : ((currentTool === "pen" || currentTool === "select" || currentTool === "text") ? "crosshair" : "default");
    return;
  }
  
  if (actionState === 'marquee') {
    actionState = 'none';
    if (selRect && selRect.w > 5) {
      const newSel = [];
      const { x: rx, y: ry, w: rw, h: rh } = selRect;
      for (const obj of objects) {
        const bb = getBBox(obj);
        if (!(bb.x > rx + rw || bb.x + bb.w < rx || bb.y > ry + rh || bb.y + bb.h < ry)) {
          newSel.push(obj);
        }
      }
      selectedObjs = newSel;
    }
    selRect = null;
    marqueeStart = null;
    render();
  } else if (actionState === 'moving' || actionState === 'resizing') {
    actionState = 'none';
    pushUndo();
  }
  if (currentTool === "pen" && currentStroke) {
    if (currentStroke.points.length > 1) {
      objects.push(currentStroke);
      pushUndo();
    }
    currentStroke = null;
    render();
  }
  if (currentTool === "arrow" && currentArrow) {
    if (Math.hypot(currentArrow.endX - currentArrow.startX, currentArrow.endY - currentArrow.startY) > 5) {
      objects.push(currentArrow);
      pushUndo();
    }
    currentArrow = null;
    render();
  }
  if (currentTool === "select" && selStart) {
    selStart = null;
    if (selRect && selRect.w > 5 && selRect.h > 5) {
      setStatus("Right-click → Export selection as PNG");
    }
    render();
  }
});

// Double-click to edit text
canvas.addEventListener("dblclick", (e) => {
  if (currentTool !== "move") return;
  const { x, y } = canvasXY(e);
  // If we double click on text, open text editor on it.
  const hit = hitTest(x, y);
  if (hit && (hit.type === "label" || hit.type === "text")) {
    openTextEditor(hit);
  }
});

// Scroll or Zoom
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  
  if (e.ctrlKey || e.metaKey) {
    // Zooming
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    
    const zoomFactor = 1.05;
    const oldZoom = zoom;
    
    if (e.deltaY < 0) {
      zoom *= zoomFactor;
    } else {
      zoom /= zoomFactor;
    }
    
    zoom = Math.min(Math.max(0.1, zoom), 5); // constrain between 0.1x and 5x
    
    // Smooth relative pan update to center the zoom on the mouse pointer
    panX = mx - (mx - panX) * (zoom / oldZoom);
    panY = my - (my - panY) * (zoom / oldZoom);
  } else {
    // Panning
    panX -= e.deltaX;
    panY -= e.deltaY;
  }
  
  render();
}, { passive: false });

// ── Inline text editor ─────────────────────────────────
function openTextEditor(obj) {
  closeTextEditor();
  editingObj = obj;
  if (!selectedObjs.includes(obj)) {
    selectedObjs = [obj];
  }

  const bb = getBBox(obj);
  const rect = canvas.getBoundingClientRect();

  textInput = document.createElement("textarea");
  textInput.value = obj.text || "";
  textInput.style.cssText = `
    position: fixed;
    left: ${bb.x * zoom + panX + rect.left}px;
    top: ${bb.y * zoom + panY + rect.top}px;
    min-width: ${Math.max(bb.w * zoom + 20, 160)}px;
    min-height: ${Math.max(bb.h * zoom + 10, 36)}px;
    font-size: ${obj.fontSize * zoom}px;
    font-family: sans-serif;
    font-weight: ${obj.fontWeight || "normal"};
    color: ${obj.type === "label" ? "#1a1a2e" : obj.color};
    background: rgba(255,255,255,0.95);
    border: 2px solid #4dabf7;
    border-radius: 4px;
    padding: 4px 6px;
    z-index: 300;
    outline: none;
    resize: both;
    line-height: 1.3;
  `;
  document.body.appendChild(textInput);
  textInput.focus();
  textInput.select();

  textInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeTextEditor();
    // Ctrl+Enter to confirm
    if (e.key === "Enter" && e.ctrlKey) closeTextEditor();
  });
  // Click outside to confirm
  setTimeout(() => {
    document.addEventListener("mousedown", onClickOutsideText);
  }, 50);
}

function onClickOutsideText(e) {
  if (textInput && !textInput.contains(e.target)) {
    closeTextEditor();
  }
}

function closeTextEditor() {
  document.removeEventListener("mousedown", onClickOutsideText);
  if (!editingObj || !textInput) return;
  const newText = textInput.value;
  if (newText.trim() === "" && editingObj.type === "text") {
    objects = objects.filter(o => o !== editingObj);
  } else {
    editingObj.text = newText;
    // Extract step number if it's a label
    if (editingObj.type === "label") {
      const match = newText.match(/\d+/); // extract the first sequence of digits
      if (match) {
        editingObj.badgeNum = parseInt(match[0], 10);
      }
    }
  }
  textInput.remove();
  textInput = null;
  editingObj = null;
  pushUndo();
  render();
}

// ── Context menu ───────────────────────────────────────
const ctxMenu = document.getElementById("context-menu");
let ctxTarget = null;

canvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const { x, y } = canvasXY(e);
  ctxTarget = hitTest(x, y);
  if (ctxTarget) {
    if (!selectedObjs.includes(ctxTarget)) {
      selectedObjs = [ctxTarget];
    }
  }

  // Toggle menu items visibility
  const editBtn = ctxMenu.querySelector('[data-action="edit"]');
  const bringBtn = ctxMenu.querySelector('[data-action="bring-front"]');
  const sendBtn = ctxMenu.querySelector('[data-action="send-back"]');
  const dupBtn = ctxMenu.querySelector('[data-action="duplicate"]');
  const delBtn = ctxMenu.querySelector('[data-action="delete"]');
  const expSelBtn = ctxMenu.querySelector('[data-action="export"]');

  const hasObj = !!ctxTarget || selectedObjs.length > 0;
  const isText = (selectedObjs.length === 1 && (selectedObjs[0].type === "label" || selectedObjs[0].type === "text"));
  const hasSel = selRect && selRect.w > 5 && selRect.h > 5;

  editBtn.style.display = isText ? "block" : "none";
  bringBtn.style.display = hasObj ? "block" : "none";
  sendBtn.style.display = hasObj ? "block" : "none";
  dupBtn.style.display = hasObj ? "block" : "none";
  delBtn.style.display = hasObj ? "block" : "none";
  expSelBtn.style.display = hasSel ? "block" : "none";

  ctxMenu.classList.remove("hidden");
  ctxMenu.style.left = e.clientX + "px";
  ctxMenu.style.top = e.clientY + "px";
  render();
});

document.addEventListener("click", (e) => {
  if (!ctxMenu.contains(e.target)) hideContextMenu();
});

function hideContextMenu() { ctxMenu.classList.add("hidden"); }

ctxMenu.addEventListener("click", (e) => {
  const action = e.target.closest("button")?.dataset.action;
  if (!action) return;
  hideContextMenu();

  switch (action) {
    case "edit":
      if (selectedObjs.length === 1) openTextEditor(selectedObjs[0]);
      break;
    case "bring-front":
      if (selectedObjs.length > 0) {
        objects = objects.filter(o => !selectedObjs.includes(o));
        objects.push(...selectedObjs);
        pushUndo(); render();
      }
      break;
    case "send-back":
      if (selectedObjs.length > 0) {
        objects = objects.filter(o => !selectedObjs.includes(o));
        objects.unshift(...selectedObjs);
        pushUndo(); render();
      }
      break;
    case "duplicate":
      if (selectedObjs.length > 0) duplicateObjs(selectedObjs);
      break;
    case "delete":
      if (selectedObjs.length > 0) {
        objects = objects.filter(o => !selectedObjs.includes(o));
        selectedObjs = [];
        pushUndo(); render();
      }
      break;
    case "export":
      exportSelection();
      break;
    case "export-all":
      exportAll();
      break;
  }
});

function duplicateObjs(objs) {
  const clones = objs.map(obj => {
    const clone = JSON.parse(JSON.stringify(obj, (k, v) => k === "bitmap" ? undefined : v));
    clone.id = uid();
    clone.x += 20;
    clone.y += 20;
    if (obj.points) {
      clone.points = obj.points.map(p => ({ x: p.x + 20, y: p.y + 20 }));
    }
    if (obj.bitmap) clone.bitmap = obj.bitmap;
    return clone;
  });
  objects.push(...clones);
  selectedObjs = clones;
  pushUndo();
  render();
}

// ── Export ──────────────────────────────────────────────
function exportRegion(rx, ry, rw, rh) {
  const EXPORT_SCALE = 3; // 3x higher resolution for high-quality prints
  const exp = document.createElement("canvas");
  exp.width = Math.ceil(rw * EXPORT_SCALE);
  exp.height = Math.ceil(rh * EXPORT_SCALE);
  const ec = exp.getContext("2d");

  ec.fillStyle = "#ffffff";
  ec.fillRect(0, 0, exp.width, exp.height);

  ec.save();
  ec.scale(EXPORT_SCALE, EXPORT_SCALE);
  ec.translate(-rx, -ry);
  for (const obj of objects) drawObj(ec, obj, true);
  ec.restore();

  exp.toBlob((blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "samba-export.png";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus("Exported PNG (" + exp.width + " x " + exp.height + ")");
  }, "image/png");
}

function exportSelection() {
  if (!selRect || selRect.w < 5 || selRect.h < 5) return;
  exportRegion(selRect.x, selRect.y, selRect.w, selRect.h);
  selRect = null;
  render();
}

function exportAll() {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const obj of objects) {
    const bb = getBBox(obj);
    x0 = Math.min(x0, bb.x); y0 = Math.min(y0, bb.y);
    x1 = Math.max(x1, bb.x + bb.w); y1 = Math.max(y1, bb.y + bb.h);
  }
  if (x0 === Infinity) return;
  const pad = 24;
  exportRegion(x0 - pad, y0 - pad, x1 - x0 + pad * 2, y1 - y0 + pad * 2);
}

function exportPDFAll() {
  if (typeof window.jspdf === 'undefined') {
    alert("jsPDF library not loaded.");
    return;
  }
  const { jsPDF } = window.jspdf;
  
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const obj of objects) {
    const bb = getBBox(obj);
    x0 = Math.min(x0, bb.x); y0 = Math.min(y0, bb.y);
    x1 = Math.max(x1, bb.x + bb.w); y1 = Math.max(y1, bb.y + bb.h);
  }
  if (x0 === Infinity) return;
  
  const pad = 24;
  const rw = x1 - x0 + pad * 2;
  const rh = y1 - y0 + pad * 2;
  const rx = x0 - pad;
  const ry = y0 - pad;
  
  const multiPage = confirm("Do you want to split the export into multiple A4 pages?\n\n(Click 'Cancel' to use a SINGLE CONTINUOUS PAGE)");

  const EXPORT_SCALE = 3; 
  const exp = document.createElement("canvas");
  exp.width = Math.ceil(rw * EXPORT_SCALE);
  exp.height = Math.ceil(rh * EXPORT_SCALE);
  const ec = exp.getContext("2d");

  ec.fillStyle = "#ffffff";
  ec.fillRect(0, 0, exp.width, exp.height);

  ec.save();
  ec.scale(EXPORT_SCALE, EXPORT_SCALE);
  ec.translate(-rx, -ry);
  for (const obj of objects) drawObj(ec, obj, true);
  ec.restore();
  
  const imgData = exp.toDataURL('image/jpeg', 0.95);
  
  setStatus("Generating PDF...");
  setTimeout(() => {
    try {
      if (multiPage) {
        const pdf = new jsPDF('p', 'mm', 'a4');
        const pdfWidth = 210;
        const pdfHeight = 297;
        const ratio = pdfWidth / exp.width;
        const totalPdfHeight = exp.height * ratio;
        
        let position = 0;
        while(position < totalPdfHeight) {
          if (position > 0) pdf.addPage();
          pdf.addImage(imgData, 'JPEG', 0, -position, pdfWidth, totalPdfHeight);
          position += pdfHeight;
        }
        pdf.save('samba-export.pdf');
        
      } else {
        const pdfWidth = 210;
        const ratio = pdfWidth / exp.width;
        const pdfHeight = exp.height * ratio;
        const pdf = new jsPDF('p', 'mm', [pdfWidth, Math.max(pdfHeight, 10)]);
        pdf.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);
        pdf.save('samba-export.pdf');
      }
      setStatus("Exported PDF successfully!");
    } catch (e) {
      console.error(e);
      setStatus("Error exporting PDF");
    }
  }, 50);
}

// ── Undo ───────────────────────────────────────────────
function pushUndo() {
  const snap = objects.map(o => {
    const c = { ...o };
    delete c.bitmap;
    return c;
  });
  undoStack.push({ snap, bitmaps: objects.filter(o => o.bitmap).map(o => ({ id: o.id, bmp: o.bitmap })) });
  if (undoStack.length > 60) undoStack.shift();
}

function undo() {
  if (undoStack.length < 2) return;
  undoStack.pop();
  const prev = undoStack[undoStack.length - 1];
  const bmpMap = new Map(prev.bitmaps.map(b => [b.id, b.bmp]));
  objects = prev.snap.map(o => {
    const obj = { ...o };
    if (bmpMap.has(obj.id)) obj.bitmap = bmpMap.get(obj.id);
    return obj;
  });
  selectedObjs = [];
  render();
}

// ── Toolbar ────────────────────────────────────────────
document.querySelectorAll(".tool").forEach(btn => {
  btn.addEventListener("click", () => {
    closeTextEditor();
    currentTool = btn.dataset.tool;
    document.querySelectorAll(".tool").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    selRect = null;
    selectedObjs = [];
    hoveredObj = null;
    canvas.style.cursor = (currentTool === "pen" || currentTool === "select" || currentTool === "text") ? "crosshair" : "default";
    render();
  });
});

document.getElementById("btn-delete").addEventListener("click", deleteSelected);
document.getElementById("btn-undo").addEventListener("click", undo);
document.getElementById("btn-export-pdf").addEventListener("click", exportPDFAll);
document.getElementById("btn-export-all").addEventListener("click", exportAll);

function deleteSelected() {
  if (selectedObjs.length === 0) return;
  objects = objects.filter(o => !selectedObjs.includes(o));
  selectedObjs = [];
  pushUndo();
  render();
}

// ── Keyboard shortcuts ─────────────────────────────────
document.addEventListener("keydown", (e) => {
  if (textInput && document.activeElement === textInput) {
    if (e.key === "Escape") closeTextEditor();
    return;
  }
  if (e.code === "Space" && !spaceDown) {
    spaceDown = true;
    if (!isPanning) canvas.style.cursor = "grab";
    e.preventDefault();
    return;
  }
  if (e.key === "v" || e.key === "V") selectTool("move");
  if (e.key === "p" || e.key === "P") selectTool("pen");
  if (e.key === "t" || e.key === "T") selectTool("text");
  if ((e.key === "s" || e.key === "S") && !e.ctrlKey) selectTool("select");
  if (e.key === "Delete" || e.key === "Backspace") deleteSelected();
  if (e.ctrlKey && e.key === "z") { e.preventDefault(); undo(); }
  if (e.key === "Escape") { selectedObjs = []; selRect = null; render(); }
});

document.addEventListener("keyup", (e) => {
  if (e.code === "Space") {
    spaceDown = false;
    if (!isPanning) {
      canvas.style.cursor = (currentTool === "pen" || currentTool === "select" || currentTool === "text") ? "crosshair" : "default";
    }
  }
});

function selectTool(name) {
  closeTextEditor();
  currentTool = name;
  selRect = null;
  hoveredObj = null;
  document.querySelectorAll(".tool").forEach(b => b.classList.toggle("active", b.dataset.tool === name));
  canvas.style.cursor = (name === "pen" || name === "select" || name === "text") ? "crosshair" : "default";
  render();
}

// ── Helpers ────────────────────────────────────────────
function setStatus(msg) {
  document.getElementById("status-text").textContent = msg;
}

function hexToRgba(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function rrect(c, x, y, w, h, r) {
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.closePath();
}

setStatus("Loading...");
