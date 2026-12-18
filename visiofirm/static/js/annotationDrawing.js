import { 
    ctx, 
    setupType, 
    currentImage,
    viewport, 
    annotations, 
    confidenceThreshold,
    selectedAnnotation,
    selectedAnnotations,
    isAnnotationSelected,
    isSelectingMarquee,
    marqueeRect,
    selectedPointIndex,
    classColors,
    gridEnabled,
    gridSize,
    canvas,
    currentAnnotation,
    isDrawing,
    isCrosshairGuidesEnabled,
    isPanning,
    mode,
    isAnnotationLabelHidden
} from './globals.js';
import { toCanvasCoords, getRotatedCorners } from './annotationCore.js';
import { getResolvedAnnotationStyle } from './annotationStyles.js';

let hoveredAnnotation = null;
let crosshairPosition = null;
let dashOffset = 0;
let neonOffset = 0;
let lastTimestamp = 0;
let animationFrameId = null;
let neonPhase = 0;

export function setHoveredAnnotation(annotation) {
    hoveredAnnotation = annotation;
}

export function setCrosshairPosition(position) {
    crosshairPosition = position;
}

function animateCanvasEffects(timestamp) {
    if (!lastTimestamp) lastTimestamp = timestamp;
    const delta = timestamp - lastTimestamp;
    dashOffset = (dashOffset + delta * 0.05) % 40;
    neonOffset += delta * 0.18;
    neonPhase = (neonPhase + delta * 0.006) % (Math.PI * 2);
    lastTimestamp = timestamp;
    if (!isDrawing) {
        drawImage();
    }
    animationFrameId = requestAnimationFrame(animateCanvasEffects);
}

requestAnimationFrame(animateCanvasEffects);

if (typeof window !== 'undefined') {
    window.addEventListener('unload', () => {
        if (animationFrameId) {
            cancelAnimationFrame(animationFrameId);
        }
    });
}

export function drawImage() {
    if (!currentImage) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const drawWidth = currentImage.width * viewport.zoom;
    const drawHeight = currentImage.height * viewport.zoom;
    if (drawWidth < canvas.width) {
        viewport.x = (canvas.width - drawWidth) / 2;
    } else {
        viewport.x = Math.max(canvas.width - drawWidth, Math.min(0, viewport.x));
    }
    if (drawHeight < canvas.height) {
        viewport.y = (canvas.height - drawHeight) / 2;
    } else {
        viewport.y = Math.max(canvas.height - drawHeight, Math.min(0, viewport.y));
    }
    ctx.drawImage(currentImage, viewport.x, viewport.y, drawWidth, drawHeight);
    drawAnnotations();
    if (currentAnnotation) {
        if (currentAnnotation.type === 'rect' || currentAnnotation.type === 'obbox') {
            drawRectAnnotation(currentAnnotation);
        } else if (currentAnnotation.type === 'polygon') {
            drawPolygonAnnotation(currentAnnotation);
        }
    }
    if (gridEnabled) {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.2)';
        for (let x = 0; x < currentImage.width; x += gridSize) {
            const canvasX = toCanvasCoords(x, 0).x;
            ctx.moveTo(canvasX, viewport.y);
            ctx.lineTo(canvasX, viewport.y + currentImage.height * viewport.zoom);
        }
        for (let y = 0; y < currentImage.height; y += gridSize) {
            const canvasY = toCanvasCoords(0, y).y;
            ctx.moveTo(viewport.x, canvasY);
            ctx.lineTo(viewport.x + currentImage.width * viewport.zoom, canvasY);
        }
        ctx.stroke();
        ctx.restore();
    }
    if (isCrosshairGuidesEnabled && crosshairPosition && !isPanning &&
        (mode === 'rect' || mode === 'polygon' || mode === 'magic')) {
        drawCrosshairGuides(drawWidth, drawHeight);
    }
    if (selectedAnnotations && selectedAnnotations.length === 1) {
        drawSelectionHandles(selectedAnnotations[0]);
    }
    if (hoveredAnnotation) {
        drawTooltip(hoveredAnnotation);
    }
    if (isSelectingMarquee && marqueeRect) {
        drawMarqueeRect(marqueeRect);
    }
}

function drawCrosshairGuides(width, height) {
    const { x, y } = crosshairPosition;
    const left = viewport.x;
    const top = viewport.y;
    const right = left + width;
    const bottom = top + height;
    if (x < left || x >= right || y < top || y >= bottom) return;

    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, width, height);
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.stroke();
    ctx.restore();
}

function drawAnnotations() {
    annotations
        .filter(anno => (
            anno.type !== 'classification' &&
            (!anno.isPreannotation || (anno.confidence >= confidenceThreshold)) &&
            !isAnnotationLabelHidden(anno.label)
        ))
        .forEach(anno => {
            if (anno.type === 'rect' || anno.type === 'obbox') {
                drawRectAnnotation(anno);
            } else if (anno.type === 'polygon') {
                drawPolygonAnnotation(anno);
            }
        });
}

function hexToRgb(hex) {
    const safeHex = `${hex}`.trim().slice(0, 7);
    const normalized = safeHex.startsWith('#') ? safeHex.slice(1) : safeHex;
    if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
        return { r: 37, g: 99, b: 235 };
    }
    return {
        r: parseInt(normalized.slice(0, 2), 16),
        g: parseInt(normalized.slice(2, 4), 16),
        b: parseInt(normalized.slice(4, 6), 16),
    };
}

function mixWithWhite(hex, ratio = 0.5) {
    const { r, g, b } = hexToRgb(hex);
    const blend = value => Math.round(value + (255 - value) * ratio);
    return `rgb(${blend(r)}, ${blend(g)}, ${blend(b)})`;
}

function alphaColor(hex, alpha = 1) {
    const { r, g, b } = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function strokeCurrentPath(style, { selected = false, perimeter = 0 } = {}) {
    const baseWidth = style.strokeWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = baseWidth;
    ctx.strokeStyle = style.strokeColor;
    ctx.shadowBlur = 0;
    ctx.stroke();

    if (!selected) return;

    const glowStrength = 0.55 + 0.45 * Math.sin(neonPhase);
    const haloColor = alphaColor(style.strokeColor, 0.3 + glowStrength * 0.2);
    const neonColor = mixWithWhite(style.strokeColor, 0.58 + glowStrength * 0.12);
    const neonCore = mixWithWhite(style.strokeColor, 0.82);

    ctx.save();
    ctx.shadowColor = haloColor;
    ctx.shadowBlur = 10 + glowStrength * 18;
    ctx.lineWidth = baseWidth + 1.5 + glowStrength * 2;
    ctx.strokeStyle = alphaColor(style.strokeColor, 0.75);
    ctx.stroke();
    ctx.restore();

    if (perimeter <= 0) return;

    const segmentLength = clamp(perimeter * 0.18, 26, 150);
    const gapLength = Math.max(1, perimeter - segmentLength);
    const travelOffset = -(neonOffset % perimeter);
    const oppositeOffset = travelOffset - perimeter / 2;

    [travelOffset, oppositeOffset].forEach(offset => {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.setLineDash([segmentLength, gapLength]);
        ctx.lineDashOffset = offset;
        ctx.shadowColor = alphaColor(neonColor, 1);
        ctx.shadowBlur = 24 + glowStrength * 22;
        ctx.lineWidth = baseWidth + 4 + glowStrength * 2;
        ctx.strokeStyle = alphaColor(neonColor, 0.98);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.setLineDash([segmentLength * 0.72, Math.max(1, perimeter - segmentLength * 0.72)]);
        ctx.lineDashOffset = offset - segmentLength * 0.08;
        ctx.shadowColor = alphaColor(neonCore, 1);
        ctx.shadowBlur = 14 + glowStrength * 14;
        ctx.lineWidth = baseWidth + 2 + glowStrength;
        ctx.strokeStyle = alphaColor(neonCore, 1);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.setLineDash([segmentLength * 0.34, Math.max(1, perimeter - segmentLength * 0.34)]);
        ctx.lineDashOffset = offset - segmentLength * 0.12;
        ctx.shadowColor = 'rgba(255, 255, 255, 1)';
        ctx.shadowBlur = 10 + glowStrength * 10;
        ctx.lineWidth = Math.max(1.5, baseWidth * 0.8 + 0.8);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.98)';
        ctx.stroke();
        ctx.restore();
    });
}

function drawRectAnnotation(anno) {
    ctx.save();
    const isSel = isAnnotationSelected(anno);
    const style = getResolvedAnnotationStyle(anno, { selected: isSel });
    const centerX = anno.x + anno.width / 2;
    const centerY = anno.y + anno.height / 2;
    const canvasCenter = toCanvasCoords(centerX, centerY);
    ctx.translate(canvasCenter.x, canvasCenter.y);
    if (anno.rotation) ctx.rotate(anno.rotation * Math.PI / 180);
    const topLeft = { x: -anno.width * viewport.zoom / 2, y: -anno.height * viewport.zoom / 2 };
    const size = { width: anno.width * viewport.zoom, height: anno.height * viewport.zoom };
    const perimeter = 2 * (size.width + size.height);
    ctx.beginPath();
    ctx.rect(topLeft.x, topLeft.y, size.width, size.height);
    ctx.globalAlpha = 1;
    ctx.setLineDash(style.dash);
    if (anno.isPreannotation) {
        ctx.lineDashOffset = dashOffset;
    }
    if (style.renderMode === 'fill' || style.renderMode === 'outline_fill') {
        ctx.fillStyle = style.fillColor;
        ctx.fill();
    }
    if (style.renderMode === 'outline' || style.renderMode === 'outline_fill') {
        strokeCurrentPath(style, { selected: isSel, perimeter });
    }
    ctx.restore();
}

function drawPolygonAnnotation(anno) {
    if (!anno.points || anno.points.length < 1) return;
    ctx.save();
    const isSel = isAnnotationSelected(anno);
    const style = getResolvedAnnotationStyle(anno, { selected: isSel });
    ctx.beginPath();
    const firstPoint = toCanvasCoords(anno.points[0].x, anno.points[0].y);
    ctx.moveTo(firstPoint.x, firstPoint.y);
    let perimeter = 0;
    let previousPoint = firstPoint;
    for (let i = 1; i < anno.points.length; i++) {
        const p = toCanvasCoords(anno.points[i].x, anno.points[i].y);
        perimeter += Math.hypot(p.x - previousPoint.x, p.y - previousPoint.y);
        ctx.lineTo(p.x, p.y);
        previousPoint = p;
    }
    if (anno.closed) {
        perimeter += Math.hypot(firstPoint.x - previousPoint.x, firstPoint.y - previousPoint.y);
        ctx.closePath();
    }
    ctx.globalAlpha = 1;
    ctx.setLineDash(style.dash);
    if (anno.isPreannotation) {
        ctx.lineDashOffset = dashOffset;
    }
    if ((style.renderMode === 'fill' || style.renderMode === 'outline_fill') && anno.closed) {
        ctx.fillStyle = style.fillColor;
        ctx.fill();
    }
    if (style.renderMode === 'outline' || style.renderMode === 'outline_fill' || !anno.closed) {
        strokeCurrentPath(style, { selected: isSel, perimeter });
    }
    
    // Draw points for in-progress polygon
    if (!anno.closed) {
        anno.points.forEach(point => {
            const p = toCanvasCoords(point.x, point.y);
            ctx.beginPath();
            ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
            ctx.fillStyle = 'red';
            ctx.fill();
        });
    }
    ctx.restore();
}

function drawTooltip(anno) {
    ctx.save();
    let x, y;
    if (anno.type === 'rect' || anno.type === 'obbox') {
        const centerX = anno.x + anno.width / 2;
        const centerY = anno.y + anno.height / 2;
        const canvasCenter = toCanvasCoords(centerX, centerY);
        x = canvasCenter.x - (anno.width * viewport.zoom) / 2;
        y = canvasCenter.y - (anno.height * viewport.zoom) / 2 - 20;
    } else if (anno.type === 'polygon') {
        const firstPoint = toCanvasCoords(anno.points[0].x, anno.points[0].y);
        x = firstPoint.x;
        y = firstPoint.y - 20;
    }
    ctx.fillStyle = 'black';
    ctx.font = '12px Arial';
    const textWidth = ctx.measureText(anno.label).width;
    const padding = 5;
    ctx.fillRect(x - padding, y - 15, textWidth + 2 * padding, 20);
    ctx.fillStyle = 'white';
    ctx.fillText(anno.label, x, y);
    ctx.restore();
}

function drawSelectionHandles(anno) {
    const shakerRadius = 2;
    const selectedHandleRadius = 14;
    if (anno.type === 'rect' || anno.type === 'obbox') {
        ctx.save();
        const centerX = anno.x + anno.width / 2;
        const centerY = anno.y + anno.height / 2;
        const canvasCenter = toCanvasCoords(centerX, centerY);
        ctx.translate(canvasCenter.x, canvasCenter.y);
        if (anno.rotation) ctx.rotate(anno.rotation * Math.PI / 180);
        const halfWidth = anno.width * viewport.zoom / 2;
        const halfHeight = anno.height * viewport.zoom / 2;
        const handles = [
            { x: -halfWidth, y: -halfHeight },
            { x: halfWidth, y: -halfHeight },
            { x: -halfWidth, y: halfHeight },
            { x: halfWidth, y: halfHeight },
            { x: 0, y: -halfHeight },
            { x: 0, y: halfHeight },
            { x: -halfWidth, y: 0 },
            { x: halfWidth, y: 0 }
        ];
        ctx.fillStyle = 'red';
        handles.forEach((handle, index) => {
            ctx.beginPath();
            ctx.arc(handle.x, handle.y, shakerRadius, 0, Math.PI * 2);
            ctx.fill();
            if (index === selectedPointIndex) {
                ctx.beginPath();
                ctx.arc(handle.x, handle.y, selectedHandleRadius, 0, Math.PI * 2);
                ctx.strokeStyle = 'blue';
                ctx.lineWidth = 3;
                ctx.stroke();
            }
        });
        if (setupType === "Oriented Bounding Box") {
            const rotationHandle = { x: 0, y: -halfHeight - 20 / viewport.zoom };
            ctx.fillStyle = 'blue';
            ctx.beginPath();
            ctx.arc(rotationHandle.x, rotationHandle.y, shakerRadius * 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = 'white';
            ctx.fillStyle = 'white';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(rotationHandle.x, rotationHandle.y, 8, -Math.PI / 2, Math.PI / 3);
            ctx.stroke();
            const angle = Math.PI / 3;
            const arrowSize = 5;
            const arrowX = rotationHandle.x + 8 * Math.cos(angle);
            const arrowY = rotationHandle.y + 8 * Math.sin(angle);
            ctx.beginPath();
            ctx.moveTo(arrowX, arrowY);
            ctx.lineTo(arrowX - arrowSize * 0.8, arrowY - arrowSize * 0.6);
            ctx.lineTo(arrowX - arrowSize * 0.3, arrowY - arrowSize * 0.3);
            ctx.lineTo(arrowX + arrowSize * 0.4, arrowY - arrowSize * 1.2);
            ctx.fill();
        }
        ctx.restore();
    } else if (anno.type === 'polygon') {
        ctx.fillStyle = 'red';
        anno.points.forEach((point, index) => {
            const p = toCanvasCoords(point.x, point.y);
            ctx.beginPath();
            ctx.arc(p.x, p.y, shakerRadius, 0, Math.PI * 2);
            ctx.fill();
            if (index === selectedPointIndex) {
                ctx.beginPath();
                ctx.arc(p.x, p.y, selectedHandleRadius, 0, Math.PI * 2);
                ctx.strokeStyle = 'blue';
                ctx.lineWidth = 3;
                ctx.stroke();
            }
        });
    }
}

export function fitToLabels() {
    if (!currentImage || !canvas) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const anno of setupType === 'Classification' ? [] : annotations) {
        if (isAnnotationLabelHidden(anno.label) ||
            (anno.isPreannotation && !(anno.confidence >= confidenceThreshold))) continue;

        let points;
        if (anno.type === 'rect' || anno.type === 'obbox') {
            if (![anno.x, anno.y, anno.width, anno.height, anno.rotation ?? 0].every(Number.isFinite) ||
                anno.width <= 0 || anno.height <= 0) continue;
            points = getRotatedCorners(anno);
        } else if (anno.type === 'polygon') {
            points = anno.points;
            if (!Array.isArray(points) || points.length < 3) continue;
        } else {
            continue;
        }
        if (!points.every(point => point && Number.isFinite(point.x) && Number.isFinite(point.y))) continue;
        for (const point of points) {
            minX = Math.min(minX, point.x);
            minY = Math.min(minY, point.y);
            maxX = Math.max(maxX, point.x);
            maxY = Math.max(maxY, point.y);
        }
    }
    if (!(maxX > minX && maxY > minY)) {
        resetView();
        return;
    }
    // Leave 10% of the canvas free and let drawImage enforce image pan bounds.
    viewport.zoom = Math.min(viewport.maxZoom, Math.max(viewport.minZoom,
        Math.min(canvas.width / (maxX - minX), canvas.height / (maxY - minY)) * 0.9));
    viewport.x = canvas.width / 2 - (minX + (maxX - minX) / 2) * viewport.zoom;
    viewport.y = canvas.height / 2 - (minY + (maxY - minY) / 2) * viewport.zoom;
    drawImage();
}

export function resetView() {
    if (!currentImage || !canvas) return;
    viewport.zoom = viewport.fitZoom || viewport.minZoom;
    viewport.x = (canvas.width - currentImage.width * viewport.zoom) / 2;
    viewport.y = (canvas.height - currentImage.height * viewport.zoom) / 2;
    drawImage();
}

function drawMarqueeRect(rect) {
    const x = Math.min(rect.startX, rect.currentX);
    const y = Math.min(rect.startY, rect.currentY);
    const w = Math.abs(rect.currentX - rect.startX);
    const h = Math.abs(rect.currentY - rect.startY);
    if (w < 1 && h < 1) return;

    ctx.save();
    let fillColor = 'rgba(99, 102, 241, 0.12)';
    let strokeColor = 'rgba(99, 102, 241, 0.9)';
    let badgeText = '';
    let badgeBg = '#6366f1';

    if (rect.op === 'add') {
        fillColor = 'rgba(16, 185, 129, 0.15)';
        strokeColor = 'rgba(16, 185, 129, 0.95)';
        badgeText = '+';
        badgeBg = '#10b981';
    } else if (rect.op === 'subtract') {
        fillColor = 'rgba(239, 68, 68, 0.15)';
        strokeColor = 'rgba(239, 68, 68, 0.95)';
        badgeText = '−';
        badgeBg = '#ef4444';
    }

    ctx.fillStyle = fillColor;
    ctx.fillRect(x, y, w, h);

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(x, y, w, h);

    if (badgeText) {
        ctx.setLineDash([]);
        ctx.fillStyle = badgeBg;
        const badgeX = rect.currentX + (rect.currentX >= rect.startX ? 8 : -20);
        const badgeY = rect.currentY + (rect.currentY >= rect.startY ? 8 : -20);
        ctx.beginPath();
        ctx.arc(badgeX + 6, badgeY + 6, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 12px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, badgeX + 6, badgeY + 6);
    }
    ctx.restore();
}
