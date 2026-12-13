import { precomputeMagicEmbeddings } from './sam.js';
import {
    currentImageKey,
    currentImage,
    currentImageIndex,
    annotations,
    annotationCache,
    undoStack,
    thumbnailImages,
    viewport,
    canvas,
    setupType,
    confidenceThreshold,
    setSelectedLabel,
    setCurrentImageKey,
    setCurrentImage,
    setAnnotations,
    setAnnotationCache,
    setUndoStack,
    setSelectedAnnotation,
    setCurrentImageIndex,
    updateTagHighlights,
    isAnnotationLabelHidden,
    isModified,
    setIsModified,
    isAutoSaveEnabled,
    isFitToLabelsEnabled
} from './globals.js';
import { drawImage, resetView, fitToLabels } from './annotationDrawing.js';
import { updateAnnotationStatus, updateClassTags } from './main.js';
import { executeSave, setImageApprovalState, syncApprovalButtons, waitForApprovalOperation } from './saveHandling.js';

export function updateAnnotationSummary() {
    const summary = document.getElementById('annotation-summary');
    if (!summary) return;

    const totalPreannotations = annotations.filter(anno => anno.isPreannotation).length;
    const shownPreannotations = annotations.filter(anno => (
        anno.isPreannotation &&
        anno.confidence >= confidenceThreshold &&
        !isAnnotationLabelHidden(anno.label)
    )).length;
    const hiddenByClass = annotations.filter(anno => anno.isPreannotation && isAnnotationLabelHidden(anno.label)).length;

    if (totalPreannotations === 0) {
        summary.textContent = 'AI: no preannotations';
        return;
    }

    const parts = [`AI: ${totalPreannotations} predicted`, `${shownPreannotations} shown`];
    if (hiddenByClass > 0) {
        parts.push(`${hiddenByClass} hidden by class`);
    }
    summary.textContent = parts.join(' | ');
}

function isAnnotationCurrentlyVisible(anno) {
    return (
        !isAnnotationLabelHidden(anno.label) &&
        (!anno.isPreannotation || anno.confidence >= confidenceThreshold)
    );
}

let switchQueue = Promise.resolve();

export function selectImage(imgElement, index = -1) {
    switchQueue = switchQueue.then(() => _selectImageInternal(imgElement, index)).catch(err => {
        console.error('Error during selectImage:', err);
    });
    return switchQueue;
}

async function _selectImageInternal(imgElement, index = -1) {
    if (typeof imgElement === 'function') imgElement = imgElement();
    if (!imgElement) return;
    if (imgElement && !imgElement.getAttribute('src')) imgElement.src = imgElement.dataset.src;
    if (!imgElement || !imgElement.getAttribute('src')) {
        console.error('Invalid image element provided to selectImage');
        return;
    }

    const imageKey = new URL(imgElement.getAttribute('src'), window.location.href).pathname;
    if (imageKey === currentImageKey) {
        return;
    }
    console.log('Selecting Image:', imageKey);

    await waitForApprovalOperation();

    // Auto-save previous image if auto-save is enabled and modifications were made
    if (currentImageKey && isAutoSaveEnabled && isModified) {
        try {
            if (!await executeSave(true, updateAnnotationStatus)) return;
        } catch (saveErr) {
            console.error('Auto-save error before switching image:', saveErr);
            return;
        }
    }

    // Load the image and its labels first, without touching editor state: until the
    // commit below, currentImageKey and annotations both still describe the old image,
    // so a save during loading can never write image A's labels under image B.
    const img = await loadImage(imageKey);
    if (!img) {
        console.error('Failed to load image:', imageKey);
        return;
    }
    const {
        statusLoaded, loadedAnnotations, loadedPreannotations, isReviewed, isUnreviewed
    } = await fetchImageLabels(imageKey);

    // Commit the switch in one synchronous step.
    if (currentImageKey) {
        // Cache the outgoing image including edits made while the next one was loading.
        if (isModified) dirtyImageKeys.add(currentImageKey);
        else dirtyImageKeys.delete(currentImageKey);
        setAnnotationCache({
            ...annotationCache,
            [currentImageKey]: [...annotations]
        });
    }
    setCurrentImageKey(imageKey);
    syncApprovalButtons();
    setCurrentImageIndex(Array.from(thumbnailImages).indexOf(imgElement));
    setCurrentImage(img);
    // Warm up Magic (SlimSAM) embeddings for the new image in the background
    precomputeMagicEmbeddings();

    // Unsaved local edits win over the server copy; otherwise show what the server has,
    // so saves made elsewhere (another tab or user) are not hidden by a stale cache.
    const restoreFromCache = dirtyImageKeys.has(imageKey) &&
        Object.prototype.hasOwnProperty.call(annotationCache, imageKey);
    const sourceAnnotations = restoreFromCache
        ? annotationCache[imageKey].map(anno => ({
            ...anno,
            type: setupType === "Oriented Bounding Box" ? 'obbox' : anno.type,
            rotation: anno.rotation || 0,
            isPreannotation: anno.isPreannotation || false // Preserve flag if cached
        }))
        : [...loadedAnnotations, ...loadedPreannotations];
    if (restoreFromCache) console.log('Using cached annotations:', sourceAnnotations);

    setAnnotations(sourceAnnotations);
    setSelectedAnnotation(null);
    if (setupType === 'Classification') {
        setSelectedLabel(sourceAnnotations.length > 0 ? sourceAnnotations[0].label : null);
        updateClassTags(); // Refresh UI with selected label
    } else {
        updateTagHighlights();
    }

    setUndoStack({
        ...undoStack,
        [imageKey]: undoStack[imageKey] || []
    });

    resizeCanvas();

    const filename = decodeURIComponent(imageKey.split('/').pop());
    // Try to find an image id from the thumbnail/grid DOM data attributes
    let imageId = null;
    try {
        const idHolder = imgElement.closest('[data-image-id]') || document.querySelector(`.thumbnail-row[data-id="${filename}"]`) || document.querySelector(`.grid-card[data-id="${filename}"]`) || document.querySelector(`#list-table tr[data-id="${filename}"]`);
        if (idHolder) imageId = idHolder.getAttribute('data-image-id') || null;
    } catch (err) {
        console.warn('Error finding image id element:', err);
        imageId = null;
    }
    const isPreannotated = loadedPreannotations.length > 0;
    const isAnnotated = !isPreannotated && !isUnreviewed && (loadedAnnotations.length > 0 || isReviewed);
    if (statusLoaded) setImageApprovalState(imageKey, isAnnotated, isUnreviewed);
    if (statusLoaded) updateAnnotationStatus(imageKey, isAnnotated, isPreannotated);

    const statusElement = document.querySelector(`[data-id="${filename}"] .image-status`);
    if (statusElement && statusLoaded) {
        statusElement.textContent = isAnnotated ? 'Annotated' : (isPreannotated ? 'Pre-Annotated' : 'Not Annotated');
        statusElement.dataset.annotated = isAnnotated ? 'true' : 'false';
        statusElement.dataset.preannotated = isPreannotated ? 'true' : 'false';
    }

    const imageInfoText = document.querySelector('.image-info-text');
    if (imageInfoText) {
        if (imageId) {
            imageInfoText.textContent = `ID: ${imageId} | ${filename} | Resolution: ${currentImage.width}x${currentImage.height}`;
        } else {
            imageInfoText.textContent = `${filename} | Resolution: ${currentImage.width}x${currentImage.height}`;
        }
    }
    const jumpInput = document.getElementById('image-jump-input');
    const jumpTotal = document.getElementById('image-jump-total');
    const curIdx = Array.from(thumbnailImages).indexOf(imgElement);
    if (jumpInput && curIdx >= 0) {
        jumpInput.value = curIdx + 1;
        jumpInput.max = thumbnailImages.length;
    }
    if (jumpTotal && thumbnailImages) {
        jumpTotal.textContent = thumbnailImages.length;
    }

    updateAnnotationSummary();
    drawImage();
    // A restored image keeps its unsaved state so auto-save and the user still see it.
    setIsModified(restoreFromCache);

    document.querySelectorAll('.thumbnail-row').forEach(row => row.classList.remove('selected'));
    const annotationRow = document.querySelector(`.thumbnail-row[data-id="${filename}"]`);
    if (annotationRow) {
        annotationRow.classList.add('selected');
        annotationRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else {
        console.warn(`No thumbnail-row found with data-id: ${filename}`);
    }

    document.querySelectorAll('.grid-card').forEach(card => card.classList.remove('selected'));
    const gridCard = imgElement.closest('.grid-card');
    if (gridCard) gridCard.classList.add('selected');
}

// Images whose cached annotations hold edits that were never saved.
const dirtyImageKeys = new Set();

/** True when the current image or any cached image has unsaved edits. */
export function hasUnsavedChanges() {
    return isModified || dirtyImageKeys.size > 0;
}

/** Forget unsaved-edit state for an image (after a save or a delete). */
export function markImageClean(imageKey) {
    dirtyImageKeys.delete(imageKey);
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('beforeunload', event => {
        if (!hasUnsavedChanges()) return;
        event.preventDefault();
        event.returnValue = '';
    });
}

function loadImage(src) {
    return new Promise(resolve => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

async function fetchImageLabels(imageKey) {
    const labels = {
        statusLoaded: false, loadedAnnotations: [], loadedPreannotations: [],
        isReviewed: false, isUnreviewed: false
    };
    try {
        const projectName = JSON.parse(document.getElementById('app-config').textContent).projectName;
        const imagePath = decodeURIComponent(imageKey.split('/').slice(-1)[0]);
        console.log('Fetching annotations for:', imagePath);
        const response = await fetch(`/annotation/get_annotations/${projectName}/${encodeURIComponent(imagePath)}`);
        const result = await response.json();

        if (response.ok && result.success) {
            labels.statusLoaded = true;
            labels.loadedAnnotations = result.annotations.map(anno => ({
                ...anno,
                type: setupType === "Oriented Bounding Box" ? 'obbox' : anno.type,
                rotation: anno.rotation || 0,
                isPreannotation: false // Flag for regular annotations
            }));
            labels.loadedPreannotations = result.preannotations.map(preanno => ({
                ...preanno,
                type: setupType === "Oriented Bounding Box" ? 'obbox' : preanno.type,
                rotation: preanno.rotation || 0,
                confidence: preanno.confidence,
                isPreannotation: true // Flag for preannotations
            }));
            labels.isReviewed = result.reviewed || false;
            labels.isUnreviewed = result.unreviewed || false;
        } else {
            console.error('Failed to fetch annotations:', result.error);
        }
    } catch (error) {
        console.error('Error fetching annotations:', error);
    }
    return labels;
}

export function resizeCanvas() {
    if (!currentImage || !currentImageKey) return;
    const container = document.querySelector('.image-container');
    const imageInfo = container?.querySelector('.image-info');
    if (!container) {
        console.error('Container element not found');
        return;
    }
    // Compute the actual inner width/height available for the canvas (exclude container padding)
    const style = getComputedStyle(container);
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const padRight = parseFloat(style.paddingRight) || 0;
    const padTop = parseFloat(style.paddingTop) || 0;
    const padBottom = parseFloat(style.paddingBottom) || 0;
    const availableWidth = Math.max(0, container.clientWidth - padLeft - padRight);
    const infoHeight = imageInfo ? imageInfo.offsetHeight : 0;
    const availableHeight = Math.max(0, container.clientHeight - padTop - padBottom - infoHeight);
    const widthScale = availableWidth / currentImage.width;
    const heightScale = availableHeight / currentImage.height;
    const fitZoom = Math.min(widthScale, heightScale) * 0.9;

    // Ensure canvas CSS size matches computed available size, then set backing size
    canvas.style.width = `${availableWidth}px`;
    canvas.style.height = `${availableHeight}px`;
    canvas.width = Math.max(1, Math.floor(availableWidth));
    canvas.height = Math.max(1, Math.floor(availableHeight));
    viewport.fitZoom = fitZoom;
    viewport.minZoom = fitZoom * 0.5;
    viewport.zoom = Math.max(viewport.minZoom, viewport.zoom);
    if (isFitToLabelsEnabled) fitToLabels();
    else resetView();
}

// Single-image delete handler: deletes currently selected image from project using modal confirmation
document.addEventListener('DOMContentLoaded', () => {
    const deleteBtn = document.getElementById('delete-image-btn');
    const singleDeleteModal = document.getElementById('delete-single-confirm-modal');
    const singleDeleteMsg = singleDeleteModal && singleDeleteModal.querySelector('#delete-single-message');
    const confirmSingleDelete = singleDeleteModal && singleDeleteModal.querySelector('#confirm-delete-single');
    const cancelSingleDelete = singleDeleteModal && singleDeleteModal.querySelector('#cancel-delete-single');
    const cancelSingleDeleteFooter = singleDeleteModal && singleDeleteModal.querySelector('#cancel-delete-single-footer');
    const headerCloseSingle = singleDeleteModal && singleDeleteModal.querySelector('.close-btn#cancel-delete-single');

    if (!deleteBtn || !singleDeleteModal || !confirmSingleDelete || !cancelSingleDelete) return;

    let pendingImageKey = null;

    deleteBtn.addEventListener('click', (e) => {
        if (!currentImageKey) {
            alert('No image selected');
            return;
        }
        pendingImageKey = currentImageKey;
        const filename = decodeURIComponent(pendingImageKey.split('/').pop());
        singleDeleteMsg.textContent = `Are you sure you want to delete ${filename}? This action cannot be undone.`;
        singleDeleteModal.style.display = 'flex';
    });

    const closeModal = () => {
        singleDeleteModal.style.display = 'none';
        pendingImageKey = null;
    };

    if (cancelSingleDelete) cancelSingleDelete.addEventListener('click', () => closeModal());
    if (cancelSingleDeleteFooter) cancelSingleDeleteFooter.addEventListener('click', () => closeModal());
    if (headerCloseSingle) headerCloseSingle.addEventListener('click', () => closeModal());

    confirmSingleDelete.addEventListener('click', async () => {
        if (!pendingImageKey) return closeModal();
        // The key is a URL path (spaces as %20); data-id holds the plain file name.
        const filename = decodeURIComponent(pendingImageKey.split('/').pop());
        const conf = JSON.parse(document.getElementById('app-config').textContent);
        const projectName = conf.projectName;

        const visibleRows = Array.from(document.querySelectorAll('#annotation-view .thumbnail-row'))
            .filter(row => !row.hidden);
        const currentRowIndex = visibleRows.findIndex(row => row.dataset.id === filename);
        const targetRow = currentRowIndex < 0 ? null
            : visibleRows[currentRowIndex + 1] || visibleRows[currentRowIndex - 1] || null;

        try {
            const resp = await fetch('/annotation/delete_images', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ project: projectName, images: [pendingImageKey] })
            });
            const result = await resp.json();
            if (result.success && !result.deleted) {
                alert(`${filename} was not found on the server; nothing was deleted.`);
            } else if (result.success) {
                markImageClean(pendingImageKey);
                document.querySelectorAll('.grid-card, .thumbnail-row, #list-table tr').forEach(node => {
                    if (node.dataset.id === filename) node.remove();
                });
                const nextCache = { ...annotationCache };
                delete nextCache[pendingImageKey];
                setAnnotationCache(nextCache);
                setCurrentImageKey(null);
                setCurrentImage(null);
                setCurrentImageIndex(-1);
                setAnnotations([]);
                setSelectedAnnotation(null);
                setIsModified(false);
                closeModal();

                const { refreshImageList } = await import('./viewManagement.js');
                refreshImageList();
                const nextImage = targetRow?.querySelector('img') || thumbnailImages[0];
                if (nextImage) {
                    await selectImage(nextImage);
                } else {
                    const context = canvas.getContext('2d');
                    context.clearRect(0, 0, canvas.width, canvas.height);
                    const imageInfo = document.querySelector('.image-info-text');
                    if (imageInfo) imageInfo.textContent = '';
                    updateAnnotationSummary();
                    syncApprovalButtons();
                }
            } else {
                alert(result.error || 'Failed to delete image');
            }
        } catch (err) {
            console.error('Delete image error:', err);
            alert('Failed to delete image');
        } finally {
            closeModal();
        }
    });
});
