import { initializeImageListControls } from './imageListControls.js';
import {
    initGlobals,
    currentImage,
    classColors,
    setSelectedClass,
    selectedAnnotation,
    selectedAnnotations,
    updateTagHighlights,
    setupType,
    setAnnotationCache,
    selectedLabel,
    setSelectedLabel,
    annotations,
    setAnnotations,
    toggleHiddenAnnotationLabel,
    isAnnotationLabelHidden,
    setSelectedAnnotation
} from './globals.js';
import { initializeGridView, switchToAnnotationView, switchToGridView, sortImages, filterImages, filterByClass, toggleClassFilter, clearClassFilters, refreshImageList, toggleView, setCustomFilterRange, setNameSearch } from './viewManagement.js';
import { initToolControls } from './toolControls.js';
import { initAnnotationInteraction } from './annotationInteraction.js';
import { initKeyboardShortcuts } from './keyboardShortcuts.js';
import { initShortcutsSidebar, updateShortcutsNotice } from './shortcutsHelp.js';
import { initSaveHandling } from './saveHandling.js';
import { selectImage, resizeCanvas, updateAnnotationSummary } from './imageHandling.js';
import { drawImage } from './annotationDrawing.js';
import { pushToUndoStack } from './annotationCore.js';
import { setConfidenceThreshold } from './globals.js';
import { initImportModal } from './importHandler.js';
import { showLoadingOverlay, hideLoadingOverlay } from './spinnerLoader.js';
import { initializeSegmentor } from './sam.js';
import { initAnnotationStyleSettings, syncQuickWorkflowSettingsUI } from './annotationStyleSettings.js';
import { initClassManagement } from './classManagement.js';

function hideLoadingAnimation() {
    const loadingOverlay = document.getElementById('loading-overlay');
    const vfLoader = document.getElementById('vf-loader');
    if (loadingOverlay && vfLoader) {
        loadingOverlay.classList.remove('active');
        vfLoader.classList.remove('active');
    }
}

// In main.js
export function updateAnnotationStatus(imagePath, isAnnotated, isPreannotated) {
    const confirmedAnnos = annotations.filter(a => !a.isPreannotation);
    const annoCount = isAnnotated ? confirmedAnnos.length : 0;
    const classCount = isAnnotated ? new Set(confirmedAnnos.map(a => a.label).filter(Boolean)).size : 0;

    const updateBadge = (container, count) => {
        if (!container) return;
        let badge = container.querySelector('.thumbnail-count-badge');
        if (!badge && count > 0) {
            badge = document.createElement('span');
            badge.className = 'thumbnail-count-badge';
            container.appendChild(badge);
        }
        if (badge) {
            badge.textContent = count;
            badge.title = `${count} annotations`;
            badge.style.display = count > 0 ? '' : 'none';
        }
    };

    const filename = decodeURIComponent(imagePath.replaceAll('\\', '/').split('/').pop());
    const findRow = selector => Array.from(document.querySelectorAll(selector)).find(row => row.dataset.id === filename);
    const gridCard = findRow('#grid-thumbnails .grid-card');
    if (gridCard) {
        const statusSpan = gridCard.querySelector('.image-status');
        const checkSpan = gridCard.querySelector('.annotated-check');
        gridCard.dataset.annotated = isAnnotated;
        gridCard.dataset.preannotated = isPreannotated ? 'true' : 'false';
        gridCard.dataset.annotationCount = annoCount;
        gridCard.dataset.classCount = classCount;
        const currentClasses = Array.from(new Set(annotations.map(a => a.label).filter(Boolean)));
        // JSON keeps class names with spaces ("traffic light") intact for the class filter.
        gridCard.dataset.classes = JSON.stringify(currentClasses);
        updateBadge(gridCard.querySelector('.card-image-container'), annoCount);

        let dotsContainer = gridCard.querySelector('.card-class-dots');
        if (dotsContainer) {
            dotsContainer.innerHTML = '';
            currentClasses.forEach(cls => {
                const dot = document.createElement('span');
                dot.className = 'card-class-dot';
                dot.dataset.class = cls;
                dot.title = cls;
                if (classColors[cls]) {
                    dot.style.backgroundColor = classColors[cls];
                }
                dotsContainer.appendChild(dot);
            });
        }

        if (statusSpan) {
            statusSpan.textContent = isAnnotated ? 'Annotated' : (isPreannotated ? 'Pre-Annotated' : 'Not Annotated');
            statusSpan.dataset.annotated = isAnnotated ? 'true' : 'false';
            statusSpan.dataset.preannotated = isPreannotated ? 'true' : 'false';
        }
        if (isAnnotated) {
            if (!checkSpan) {
                const newCheck = document.createElement('span');
                newCheck.className = 'annotated-check';
                newCheck.innerHTML = '<i class="fas fa-check"></i>';
                gridCard.querySelector('.card-image-container').appendChild(newCheck);
            }
        } else if (checkSpan) {
            checkSpan.remove();
        }
    }
    const listRow = findRow('#list-table tbody tr');
    if (listRow) {
        listRow.dataset.annotated = isAnnotated;
        listRow.dataset.preannotated = isPreannotated ? 'true' : 'false';
        listRow.dataset.annotationCount = annoCount;
        listRow.dataset.classCount = classCount;
        const statusCell = listRow.cells[4];
        const annotatorCell = listRow.cells[5];
        if (statusCell) {
            statusCell.textContent = isAnnotated ? 'Annotated' : (isPreannotated ? 'Pre-Annotated' : 'Not Annotated');
            statusCell.dataset.annotated = isAnnotated ? 'true' : 'false';
            statusCell.dataset.preannotated = isPreannotated ? 'true' : 'false';
        }
        if (isAnnotated && annotatorCell) {
            const appConfig = document.getElementById('app-config');
            const currentUserAvatar = appConfig.dataset.currentUserAvatar || '';
            listRow.dataset.annotator = currentUserAvatar;
            annotatorCell.innerHTML = currentUserAvatar ? `<div class="avatar">${currentUserAvatar}</div>` : '-';
        } else if (annotatorCell) {
            listRow.dataset.annotator = 'null';
            annotatorCell.innerHTML = '-';
        }
    }
    const thumbnailRow = findRow('#annotation-view .thumbnail-row');
    if (thumbnailRow) {
        thumbnailRow.dataset.annotated = isAnnotated;
        thumbnailRow.dataset.preannotated = isPreannotated ? 'true' : 'false';
        thumbnailRow.dataset.annotationCount = annoCount;
        thumbnailRow.dataset.classCount = classCount;
        updateBadge(thumbnailRow.querySelector('.thumbnail-image'), annoCount);
    }
    refreshImageList();
}

function updateBulkActionsState() {
    const checkboxes = document.querySelectorAll('.image-checkbox:checked');
    const hasSelections = checkboxes.length > 0;
    document.getElementById('download-btn').disabled = !hasSelections;
    document.getElementById('delete-images-btn').disabled = !hasSelections;
    const totalCheckboxes = document.querySelectorAll('.grid-card:not([hidden]) .image-checkbox, #list-table tr:not([hidden]) .image-checkbox').length;
    const selectAllBtn = document.getElementById('select-all-btn');
    if (checkboxes.length === totalCheckboxes && totalCheckboxes > 0) {
        selectAllBtn.innerHTML = '<i class="fas fa-check-square"></i> Deselect All';
    } else {
        selectAllBtn.innerHTML = '<i class="fas fa-check-square"></i> Select All';
    }
}

function generateClassTags() {
    const container = document.getElementById('class-tags-container');
    container.innerHTML = '';

    if (setupType === 'Classification') {
        const left = document.createElement('div');
        left.id = 'available-classes';
        left.className = 'classes-left';

        const right = document.createElement('div');
        right.id = 'selected-classes';
        right.className = 'classes-right';

        container.appendChild(left);
        container.appendChild(right);

        updateClassTags(); // Initial population
    } else {
        // Non-classification: render tags directly
        Object.entries(classColors).forEach(([cls, color]) => {
            const tag = document.createElement('span');
            tag.className = 'class-tag';
            tag.dataset.class = cls;
            tag.style.backgroundColor = color;
            if (isAnnotationLabelHidden(cls)) {
                tag.classList.add('hidden-class-tag');
            }

            const label = document.createElement('span');
            label.className = 'class-tag-label';
            label.textContent = cls;

            tag.addEventListener('click', () => {
                if (selectedAnnotations && selectedAnnotations.length > 0) {
                    pushToUndoStack();
                    selectedAnnotations.forEach(ann => { ann.label = cls; });
                    setSelectedClass(cls);
                    drawImage();
                    updateTagHighlights();
                } else if (selectedAnnotation) {
                    pushToUndoStack();
                    selectedAnnotation.label = cls;
                    setSelectedClass(cls);
                    drawImage();
                    updateTagHighlights();
                } else {
                    setSelectedClass(cls);
                    updateTagHighlights();
                }
            });

            const visibilityBtn = document.createElement('button');
            visibilityBtn.type = 'button';
            visibilityBtn.className = 'class-visibility-btn';
            visibilityBtn.title = isAnnotationLabelHidden(cls) ? `Show ${cls}` : `Hide ${cls}`;
            visibilityBtn.innerHTML = `<i class="fas ${isAnnotationLabelHidden(cls) ? 'fa-eye-slash' : 'fa-eye'}"></i>`;
            visibilityBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                const isHidden = toggleHiddenAnnotationLabel(cls);
                if (isHidden && selectedAnnotation?.label === cls) {
                    setSelectedAnnotation(null);
                    updateTagHighlights();
                }
                generateClassTags();
                updateAnnotationSummary();
                drawImage();
            });

            tag.appendChild(label);
            tag.appendChild(visibilityBtn);
            container.appendChild(tag);
        });

        // Select the first tag by default
        if (Object.keys(classColors).length > 0) {
            const firstTag = container.querySelector('.class-tag');
            if (firstTag) {
                firstTag.classList.add('selected');
                setSelectedClass(firstTag.dataset.class);
            }
        }
    }

    // 🔍 Attach filtering after tags are rendered
    const searchInput = document.getElementById('class-search-input');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            const search = e.target.value.toLowerCase();
            document.querySelectorAll('#class-tags-container .class-tag').forEach(tag => {
                const text = tag.querySelector('.class-tag-label')?.textContent.toLowerCase() || '';
                tag.style.display = text.includes(search) ? 'flex' : 'none';
            });
        });
    }
}

function generateClassColors(classes) {
    const totalClasses = classes.length;
    const goldenAngle = 180 * (3 - Math.sqrt(5));
    let hue = 0;
    classes.forEach((cls, index) => {
        hue = (hue + goldenAngle) % 360;
        const saturation = 80 + Math.random() * 10;
        const lightness = 50 + Math.random() * 5;
        const color = hslToHex(hue, saturation, lightness);
        classColors[cls] = color + 'FF';
    });
}

function hslToHex(h, s, l) {
    h /= 360;
    s /= 100;
    l /= 100;
    let r, g, b;
    if (s === 0) {
        r = g = b = l;
    } else {
        const hue2rgb = (p, q, t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
        };
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        r = hue2rgb(p, q, h + 1 / 3);
        g = hue2rgb(p, q, h);
        b = hue2rgb(p, q, h - 1 / 3);
    }
    const toHex = x => {
        const hex = Math.round(x * 255).toString(16);
        return hex.length === 1 ? '0' + hex : hex;
    };
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function showSuccessModal(message) {
    const modal = document.getElementById('save-modal');
    const saveMessage = modal.querySelector('.save-message');
    saveMessage.textContent = message;
    const modalContent = modal.querySelector('.modal-content');
    modalContent.classList.add('blue-theme');
    modal.style.display = 'block';
    setTimeout(() => {
        modal.style.display = 'none';
        modalContent.classList.remove('blue-theme');
    }, 3000);
}

document.addEventListener('DOMContentLoaded', function () {
    // Share the guard across module URLs so page handlers are installed only once.
    if (document.documentElement.dataset.annotationInitialized === 'true') return;
    document.documentElement.dataset.annotationInitialized = 'true';
    // Older versions wrote every cached image here and never read it back; free the quota.
    try { localStorage.removeItem('annotationCache'); } catch (error) { /* storage unavailable */ }
    initGlobals();
    const config = JSON.parse(document.getElementById('app-config').textContent);
    const projectName = config.projectName;
    const setupType = config.setupType;
    const classes = config.classes;
    generateClassColors(classes);
    initAnnotationStyleSettings(config);
    generateClassTags();
    initClassManagement(config);
    initializeGridView();
    hideLoadingAnimation();

    // If a `focus` query param is present, open that image in annotation view
    (function handleFocusParam() {
        try {
            const params = new URLSearchParams(window.location.search);
            const focus = params.get('focus');
            if (!focus) return;
            const decoded = decodeURIComponent(focus);

            // Try to find the image in grid, list or annotation thumbnails
            let img = document.querySelector(`#grid-thumbnails .grid-card[data-id="${decoded}"] img`)
                || document.querySelector(`#list-table tbody tr[data-id="${decoded}"] img`)
                || document.querySelector(`#annotation-view .thumbnail-row[data-id="${decoded}"] img`);

            if (img) {
                switchToAnnotationView(img);
                // remove focus param from URL
                params.delete('focus');
                const newUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
                window.history.replaceState({}, '', newUrl);
            } else {
                // Thumbnails might be lazy-loaded; try again shortly
                setTimeout(() => {
                    const img2 = document.querySelector(`#annotation-view .thumbnail-row[data-id="${decoded}"] img`);
                    if (img2) switchToAnnotationView(img2);
                }, 200);
            }
        } catch (e) {
            console.warn('Error handling focus param', e);
        }
    })();

    function handleCheckboxChange(e) {
        const checkbox = e.target;
        const path = checkbox.dataset.path;
        document.querySelectorAll(`.image-checkbox[data-path="${path}"]`).forEach(cb => {
            cb.checked = checkbox.checked;
        });
        updateBulkActionsState();
    }

    document.querySelectorAll('.image-checkbox').forEach(checkbox => {
        checkbox.addEventListener('change', handleCheckboxChange);
        checkbox.addEventListener('click', e => e.stopPropagation());
    });

    document.querySelectorAll('#list-table tbody tr').forEach(row => {
        row.addEventListener('click', (e) => {
            if (!e.target.closest('.image-checkbox')) {
                const img = row.querySelector('img');
                if (img) switchToAnnotationView(img);
            }
        });
    });

    document.querySelectorAll('#grid-thumbnails .grid-card img').forEach(img => {
        img.addEventListener('click', (e) => {
            if (!e.target.closest('.card-checkbox')) {
                switchToAnnotationView(img);
            }
        });
    });

    const viewportBtnGrid = document.getElementById('viewport-btn-grid');
    if (viewportBtnGrid) {
        viewportBtnGrid.addEventListener('click', () => switchToAnnotationView());
    }
    const viewportBtnTop = document.getElementById('viewport-btn-top');
    if (viewportBtnTop) {
        viewportBtnTop.addEventListener('click', () => switchToAnnotationView());
    }

    // Expose filter actions globally for imageListControls
    window.VisioFirmFilterActions = {
        toggleClassFilter: (cls) => {
            toggleClassFilter(cls);
            updateBulkActionsState();
        },
        clearClassFilters: () => {
            clearClassFilters();
            updateBulkActionsState();
        }
    };

    // Colorize card class dots & filter dropdown class dots and attach click-to-filter
    function applyCardClassDotColors() {
        document.querySelectorAll('.card-class-dot, .filter-class-dot').forEach(dot => {
            const cls = dot.dataset.class;
            if (cls && classColors[cls]) {
                dot.style.backgroundColor = classColors[cls];
            }
        });
    }
    applyCardClassDotColors();

    const gridThumbnails = document.getElementById('grid-thumbnails');
    if (gridThumbnails) {
        gridThumbnails.addEventListener('click', (e) => {
            const dot = e.target.closest('.card-class-dot');
            if (!dot) return;
            e.stopPropagation();
            const cls = dot.dataset.class;
            if (cls) {
                filterByClass(cls);
                updateBulkActionsState();
            }
        });
    }
    document.getElementById('viewport-btn-annotation').addEventListener('click', switchToGridView);

    // Quick workflow settings in the annotation toolbar.
    const studioSettingsBtn = document.getElementById('studio-settings-btn');
    if (studioSettingsBtn) {
        const menu = document.getElementById('quick-settings-menu');
        const anchor = document.getElementById('quick-settings-anchor');
        const closeMenu = () => {
            menu.hidden = true;
            studioSettingsBtn.setAttribute('aria-expanded', 'false');
        };
        studioSettingsBtn.addEventListener('click', () => {
            menu.hidden = !menu.hidden;
            studioSettingsBtn.setAttribute('aria-expanded', String(!menu.hidden));
            if (!menu.hidden) {
                syncQuickWorkflowSettingsUI();
            }
        });
        document.addEventListener('click', event => {
            if (!anchor.contains(event.target)) closeMenu();
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !menu.hidden) {
                closeMenu();
                studioSettingsBtn.focus();
            }
        });
        document.getElementById('quick-settings-more').addEventListener('click', () => {
            closeMenu();
            switchToGridView();
            const tabBtnSettings = document.getElementById('tab-btn-settings');
            if (tabBtnSettings) {
                tabBtnSettings.click();
            } else {
                document.dispatchEvent(new CustomEvent('project-tab-change', { detail: 'settings' }));
            }
        });
    }

    initializeImageListControls({ sortImages, filterImages, setCustomFilterRange, onChange: updateBulkActionsState });

    document.querySelectorAll('.thumbnail-row').forEach(row => {
        row.addEventListener('click', () => {
            const img = row.querySelector('img');
            if (img && !img.src) {
                img.src = img.dataset.src;
            }
            selectImage(img);
        });
    });

    document.getElementById('grid-toggle-btn').addEventListener('click', () => toggleView('grid'));
    document.getElementById('list-toggle-btn').addEventListener('click', () => toggleView('list'));

    // Status filter pills (Ultralytics HUB style)
    document.querySelectorAll('.status-pill').forEach(pill => {
        pill.addEventListener('click', () => {
            document.querySelectorAll('.status-pill').forEach(p => p.classList.remove('active'));
            pill.classList.add('active');
            filterImages(pill.dataset.filter);
            updateBulkActionsState();
        });
    });

    // Live search by image name
    const imageSearch = document.getElementById('image-name-search');
    if (imageSearch) {
        imageSearch.addEventListener('input', (e) => {
            setNameSearch(e.target.value);
            updateBulkActionsState();
        });
    }

    document.getElementById('delete-images-btn').addEventListener('click', () => {
        const checkedBoxes = document.querySelectorAll('.image-checkbox:checked');
        if (checkedBoxes.length === 0) {
            alert('No images selected for deletion');
            return;
        }

        const imageUrls = [...new Set(Array.from(checkedBoxes).map(cb => cb.dataset.path))];

        const deleteModal = document.getElementById('delete-images-confirm-modal');
        const deleteMessage = document.getElementById('delete-images-message');
        deleteMessage.textContent = `Are you sure you want to delete ${imageUrls.length} selected image${imageUrls.length > 1 ? 's' : ''}?`;
        deleteModal.style.display = 'flex';

        document.getElementById('confirm-delete-images').onclick = async () => {
            try {
                const response = await fetch('/annotation/delete_images', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        project: config.projectName,
                        images: imageUrls
                    })
                });

                const result = await response.json();
                if (result.success) {
                    deleteModal.style.display = 'none';
                    if ((result.deleted ?? imageUrls.length) < imageUrls.length) {
                        alert(`Deleted ${result.deleted} of ${imageUrls.length} images; the rest were not found on the server.`);
                    }
                    const galleryUrl = new URL(window.location.href);
                    galleryUrl.searchParams.delete('focus');
                    window.location.replace(galleryUrl.toString());
                } else {
                    alert(result.error || 'Failed to delete images');
                }
            } catch (error) {
                console.error('Delete error:', error);
                alert('Failed to delete images');
            }
        };

        document.getElementById('cancel-delete-images').onclick = () => {
            deleteModal.style.display = 'none';
        };
        document.getElementById('cancel-delete-images-footer').onclick = () => {
            deleteModal.style.display = 'none';
        };
    });

    if (config.setupType !== 'Classification') {
        initToolControls();
    }
    initAnnotationInteraction();
    initKeyboardShortcuts();
    initShortcutsSidebar();
    updateShortcutsNotice();
    initSaveHandling(updateAnnotationStatus);
    initializeSegmentor();

    const selectAllBtn = document.getElementById('select-all-btn');
    const downloadBtn = document.getElementById('download-btn');
    const deleteBtn = document.getElementById('delete-images-btn');
    const exportBtn = document.getElementById('export-btn');
    const exportModal = document.getElementById('export-modal');
    const exportCloseBtn = document.querySelector('.export-close-btn');
    const cancelExportBtn = document.getElementById('cancel-export');
    const confirmExportBtn = document.getElementById('confirm-export');
    const formatCards = document.querySelectorAll('.format-card');
    const nextExportBtn = document.getElementById('next-export-button');
    const backExportBtn = document.getElementById('back-export-button');
    const enableSplitting = document.getElementById('enable-splitting');
    const splitCheckboxes = document.querySelectorAll('input[name="split"]');
    const ratioControls = document.querySelectorAll('.ratio-control');
    const ratioTotal = document.getElementById('ratio-total-value');
    const ratioError = document.getElementById('ratio-error');
    const tabLinks = document.querySelectorAll('.tab-link');
    const tabContents = document.querySelectorAll('.tab-content');

    if (config.setupType !== 'Classification') {
        const confidenceSlider = document.getElementById('confidence-slider');
        const confidenceValue = document.getElementById('confidence-value');
        const hidePredictionBtn = document.getElementById('hide-prediction-btn');
        let lastConfidenceValue = 0.4;

        if (hidePredictionBtn) {
            hidePredictionBtn.addEventListener('click', () => {
                const slider = document.getElementById('confidence-slider');
                const confidenceValueSpan = document.getElementById('confidence-value');
                if (slider.classList.contains('disabled')) {
                    slider.classList.remove('disabled');
                    setConfidenceThreshold(lastConfidenceValue);
                    confidenceValueSpan.textContent = lastConfidenceValue.toFixed(2);
                    hidePredictionBtn.innerHTML = '<i class="fa-solid fa-eye"></i> <span>AI</span>';
                    hidePredictionBtn.classList.remove('active');
                } else {
                    lastConfidenceValue = parseFloat(slider.value);
                    slider.classList.add('disabled');
                    setConfidenceThreshold(1.01);
                    confidenceValueSpan.textContent = '1.01';
                    hidePredictionBtn.innerHTML = '<i class="fa-solid fa-eye-slash"></i> <span>AI</span>';
                    hidePredictionBtn.classList.add('active');
                }
                updateAnnotationSummary();
                drawImage();
            });
        }

        if (confidenceSlider) {
            confidenceSlider.addEventListener('input', () => {
                const value = parseFloat(confidenceSlider.value);
                lastConfidenceValue = value;
                setConfidenceThreshold(value);
                confidenceValue.textContent = value.toFixed(2);
                updateAnnotationSummary();
                drawImage();
            });
        }
    }

    function updateButtonStates() {
        const checkedCount = document.querySelectorAll('.image-checkbox:checked').length;
        const isAnyChecked = checkedCount > 0;
        downloadBtn.disabled = !isAnyChecked;
        deleteBtn.disabled = !isAnyChecked;
    }

    updateButtonStates();

    tabLinks.forEach(link => {
        link.addEventListener('click', () => {
            const tabId = link.getAttribute('data-tab');
            tabLinks.forEach(l => l.classList.remove('active'));
            link.classList.add('active');
            tabContents.forEach(content => content.classList.remove('active'));
            document.getElementById(tabId).classList.add('active');
        });
    });

    enableSplitting.addEventListener('change', function () {
        const isEnabled = this.checked;
        document.querySelectorAll('.ratio-control input[type="checkbox"]:not(#train-split)').forEach(checkbox => {
            checkbox.disabled = !isEnabled;
        });
        const presetsGroup = document.getElementById('split-presets-group');
        if (presetsGroup) {
            presetsGroup.style.opacity = isEnabled ? '1' : '0.4';
            presetsGroup.style.pointerEvents = isEnabled ? 'auto' : 'none';
        }
        updateRatioControls();
        adjustRatios();
    });

    splitCheckboxes.forEach(checkbox => {
        checkbox.addEventListener('change', function () {
            if (!this.checked && this.value !== 'train') {
                ratios[this.value] = 0;
                const rangeEl = document.getElementById(`${this.value}-ratio`);
                const numEl = document.getElementById(`${this.value}-ratio-value`);
                if (rangeEl) rangeEl.value = 0;
                if (numEl) numEl.value = 0;
            } else if (this.checked && ratios[this.value] === 0) {
                ratios[this.value] = 15;
                const rangeEl = document.getElementById(`${this.value}-ratio`);
                const numEl = document.getElementById(`${this.value}-ratio-value`);
                if (rangeEl) rangeEl.value = 15;
                if (numEl) numEl.value = 15;
            }
            updateRatioControls();
            adjustRatios();
        });
    });

    // Only the export split controls: other sliders and number fields have no .ratio-control.
    document.querySelectorAll('.ratio-control input[type="range"], .ratio-control input[type="number"]').forEach(input => {
        input.addEventListener('input', function () {
            const split = this.closest('.ratio-control').dataset.split;
            const value = parseInt(this.value) || 0;

            if (this.type === 'range') {
                document.getElementById(`${split}-ratio-value`).value = value;
            } else {
                document.getElementById(`${split}-ratio`).value = value;
            }

            ratios[split] = value;
            adjustRatios();
        });
    });

    // Preset buttons handling
    const presetBtns = document.querySelectorAll('.preset-btn');
    presetBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            if (!enableSplitting.checked) return;
            presetBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const [t, v, te] = btn.dataset.preset.split(',').map(Number);
            const trainCb = document.getElementById('train-split');
            const valCb = document.getElementById('val-split');
            const testCb = document.getElementById('test-split');
            if (trainCb) trainCb.checked = true;
            if (valCb) valCb.checked = true;
            if (testCb) testCb.checked = true;
            ratios.train = t;
            ratios.val = v;
            ratios.test = te;
            updateRatioInputs();
            updateRatioControls();
            adjustRatios();
        });
    });

    function updateRatioControls() {
        const isEnabled = enableSplitting.checked;
        ratioControls.forEach(control => {
            control.style.display = 'flex';
            const cb = control.querySelector('input[type="checkbox"]');
            const slider = control.querySelector('input[type="range"]');
            const numInput = control.querySelector('input[type="number"]');

            if (!isEnabled) {
                control.classList.add('disabled-split');
                if (cb && cb.id !== 'train-split') cb.disabled = true;
                if (slider) slider.disabled = true;
                if (numInput) numInput.disabled = true;
            } else if (cb && cb.id !== 'train-split' && !cb.checked) {
                control.classList.add('disabled-split');
                cb.disabled = false;
                if (slider) slider.disabled = true;
                if (numInput) numInput.disabled = true;
            } else {
                control.classList.remove('disabled-split');
                if (cb && cb.id !== 'train-split') cb.disabled = false;
                if (slider) slider.disabled = false;
                if (numInput) numInput.disabled = false;
            }
        });
    }

    function adjustRatios() {
        const segTrain = document.getElementById('dist-segment-train');
        const segVal = document.getElementById('dist-segment-val');
        const segTest = document.getElementById('dist-segment-test');
        const valTrain = document.getElementById('dist-val-train');
        const valVal = document.getElementById('dist-val-val');
        const valTest = document.getElementById('dist-val-test');
        const statusBadge = document.getElementById('ratio-status-badge');

        if (!enableSplitting.checked) {
            ratios = { train: 100, test: 0, val: 0 };
            updateRatioInputs();
            if (ratioTotal) ratioTotal.textContent = '100';
            if (ratioError) ratioError.style.display = 'none';
            if (statusBadge) {
                statusBadge.className = 'ratio-status-badge valid';
                statusBadge.innerHTML = '<i class="fa-solid fa-circle-check"></i> <span>Total:</span> <strong id="ratio-total-value">100</strong>% <span class="badge-status-text">(Single Train Split)</span>';
            }
            if (segTrain) { segTrain.style.width = '100%'; segTrain.style.display = 'flex'; }
            if (valTrain) valTrain.textContent = '100%';
            if (segVal) { segVal.style.width = '0%'; segVal.style.display = 'none'; }
            if (segTest) { segTest.style.width = '0%'; segTest.style.display = 'none'; }
            const confirmBtn = document.getElementById('confirm-export');
            if (confirmBtn) confirmBtn.disabled = false;
            return;
        }

        const selectedSplits = Array.from(splitCheckboxes)
            .filter(cb => cb.checked)
            .map(cb => cb.value);

        if (selectedSplits.length === 1 && selectedSplits[0] === 'train') {
            ratios.train = 100;
            ratios.test = 0;
            ratios.val = 0;
            updateRatioInputs();
            if (ratioTotal) ratioTotal.textContent = '100';
            if (ratioError) ratioError.style.display = 'none';
            if (statusBadge) {
                statusBadge.className = 'ratio-status-badge valid';
                statusBadge.innerHTML = '<i class="fa-solid fa-circle-check"></i> <span>Total:</span> <strong id="ratio-total-value">100</strong>% <span class="badge-status-text">(Valid)</span>';
            }
            if (segTrain) { segTrain.style.width = '100%'; segTrain.style.display = 'flex'; }
            if (valTrain) valTrain.textContent = '100%';
            if (segVal) { segVal.style.width = '0%'; segVal.style.display = 'none'; }
            if (segTest) { segTest.style.width = '0%'; segTest.style.display = 'none'; }
            const confirmBtn = document.getElementById('confirm-export');
            if (confirmBtn) confirmBtn.disabled = false;
            return;
        }

        const total = selectedSplits.reduce((sum, split) => sum + (ratios[split] || 0), 0);
        if (ratioTotal) ratioTotal.textContent = total;

        // Update live segments
        const trainW = selectedSplits.includes('train') ? ratios.train : 0;
        const valW = selectedSplits.includes('val') ? ratios.val : 0;
        const testW = selectedSplits.includes('test') ? ratios.test : 0;

        if (segTrain) {
            segTrain.style.width = `${trainW}%`;
            if (valTrain) valTrain.textContent = `${trainW}%`;
            segTrain.style.display = trainW > 0 ? 'flex' : 'none';
        }
        if (segVal) {
            segVal.style.width = `${valW}%`;
            if (valVal) valVal.textContent = `${valW}%`;
            segVal.style.display = valW > 0 ? 'flex' : 'none';
        }
        if (segTest) {
            segTest.style.width = `${testW}%`;
            if (valTest) valTest.textContent = `${testW}%`;
            segTest.style.display = testW > 0 ? 'flex' : 'none';
        }

        const confirmBtn = document.getElementById('confirm-export');
        if (total !== 100) {
            if (ratioError) ratioError.style.display = 'flex';
            if (statusBadge) {
                statusBadge.className = 'ratio-status-badge invalid';
                statusBadge.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> <span>Total:</span> <strong id="ratio-total-value">${total}</strong>% <span class="badge-status-text">(Must equal 100%)</span>`;
            }
            if (confirmBtn) confirmBtn.disabled = true;
        } else {
            if (ratioError) ratioError.style.display = 'none';
            if (statusBadge) {
                statusBadge.className = 'ratio-status-badge valid';
                statusBadge.innerHTML = '<i class="fa-solid fa-circle-check"></i> <span>Total:</span> <strong id="ratio-total-value">100</strong>% <span class="badge-status-text">(Valid)</span>';
            }
            if (confirmBtn) confirmBtn.disabled = false;
        }

        // Sync active preset chip
        const curPreset = `${ratios.train},${ratios.val},${ratios.test}`;
        presetBtns.forEach(btn => {
            if (btn.dataset.preset === curPreset && total === 100 && enableSplitting.checked) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
    }

    function updateRatioInputs() {
        for (const split in ratios) {
            const rangeEl = document.getElementById(`${split}-ratio`);
            const numEl = document.getElementById(`${split}-ratio-value`);
            if (rangeEl) rangeEl.value = ratios[split];
            if (numEl) numEl.value = ratios[split];
        }
    }

    let ratios = {
        train: 70,
        test: 15,
        val: 15
    };

    selectAllBtn.addEventListener('click', () => {
        const visibleCheckboxes = Array.from(document.querySelectorAll('.grid-card:not([hidden]) .image-checkbox, #list-table tr:not([hidden]) .image-checkbox'));
        const allChecked = visibleCheckboxes.every(checkbox => checkbox.checked);
        visibleCheckboxes.forEach(checkbox => {
            checkbox.checked = !allChecked;
        });
        updateBulkActionsState();
        updateButtonStates();
    });

    document.querySelectorAll('.image-checkbox').forEach(checkbox => {
        checkbox.addEventListener('change', updateButtonStates);
    });

    const importModalElement = document.getElementById('import-images-modal');
    const importForm = document.getElementById('import-images-form');
    const importDropZone = document.getElementById('import-images-drop-zone');
    const importFileInput = document.getElementById('import-images-file-input');
    const importFileList = document.getElementById('import-images-file-list');
    const importCloseBtn = document.querySelector('.import-close-btn');
    const importCompressMsg = document.getElementById('import-images-compress-message');
    const importProgressContainer = document.getElementById('import-images-progress-container');
    const importBtn = document.getElementById('import-images-btn');
    const importSubmitBtn = importForm.querySelector('.create-btn');

    const importModal = initImportModal(
        importModalElement,
        importForm,
        importDropZone,
        importFileInput,
        importFileList,
        importCloseBtn,
        importCompressMsg,
        importProgressContainer,
        importSubmitBtn,
        true
    );

    importBtn.addEventListener('click', () => {
        importModalElement.style.display = 'flex';
        importModal.reset();
        importSubmitBtn.disabled = true;
    });

    importForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (importModal.getFiles().length === 0) {
            alert('Please select at least one image to import');
            return;
        }
        try {
            importSubmitBtn.disabled = true;
            const uploadId = await importModal.uploadQueuedFiles();
            if (!uploadId) {
                alert('Please select at least one image to import');
                importSubmitBtn.disabled = false;
                return;
            }

            showLoadingOverlay('Importing images...');

            const formData = new FormData();
            formData.append('project_name', projectName);
            formData.append('upload_id', uploadId);
            const response = await fetch('/import_images', {
                method: 'POST',
                body: formData
            });
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            const result = await response.json();
            if (result.success) {
                importProgressContainer.innerHTML = '<p class="upload-success">Upload complete!</p>';
                setTimeout(() => {
                    importModalElement.style.display = 'none';
                    location.reload();
                }, 1000);
            } else {
                alert(result.error || 'Failed to import images');
                importSubmitBtn.disabled = false;
            }
        } catch (error) {
            console.error('Import error:', error);
            alert('Failed to import images: ' + error.message);
            importSubmitBtn.disabled = importModal.getFiles().length === 0;
        } finally {
            hideLoadingOverlay();
        }
    });

    const downloadModal = document.getElementById('download-modal');
    const downloadCloseBtn = document.querySelector('#download-modal .close-btn');
    const cancelDownloadBtn = document.getElementById('cancel-download');
    const confirmDownloadBtn = document.getElementById('confirm-download');

    downloadBtn.addEventListener('click', () => {
        const selectedCheckboxes = document.querySelectorAll('.image-checkbox:checked');
        if (selectedCheckboxes.length === 0) {
            alert('No images selected for download');
            return;
        }
        downloadModal.style.display = 'flex';
    });

    if (downloadCloseBtn) {
        downloadCloseBtn.addEventListener('click', () => {
            downloadModal.style.display = 'none';
        });
    }

    cancelDownloadBtn.addEventListener('click', () => {
        downloadModal.style.display = 'none';
    });

    document.getElementById('download-direct').addEventListener('change', () => {
        document.getElementById('dl-path-container').style.display = 'none';
    });

    document.getElementById('download-path').addEventListener('change', () => {
        document.getElementById('dl-path-container').style.display = 'block';
    });

    confirmDownloadBtn.addEventListener('click', async () => {
        const option = document.querySelector('input[name="dl_option"]:checked').value;
        const filenames = [...new Set(Array.from(document.querySelectorAll('.image-checkbox:checked')).map(cb => cb.dataset.path.split('/').pop()))];
        let data = {
            project: projectName,
            images: filenames
        };
        if (option === 'path') {
            const savePath = document.getElementById('dl-path-input').value.trim();
            if (!savePath) {
                alert('Please enter the save path');
                return;
            }
            data.save_path = savePath;
        }
        showLoadingOverlay('Downloading...');
        try {
            const response = await fetch('/annotation/download_images', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            if (!response.ok) {
                throw new Error(response.statusText);
            }
            const contentType = response.headers.get('content-type');
            if (contentType && contentType.includes('application/json')) {
                const result = await response.json();
                if (result.success) {
                    showSuccessModal(`Images saved to ${result.saved_file}`);
                } else {
                    throw new Error(result.error || 'Unknown error');
                }
            } else {
                const blob = await response.blob();
                const url = window.URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${projectName}_images.zip`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                window.URL.revokeObjectURL(url);
            }
            downloadModal.style.display = 'none';
        } catch (error) {
            console.error('Download error:', error);
            alert('Failed to download/save images: ' + error.message);
        } finally {
            hideLoadingOverlay();
        }
    });

    let selectedFormat = null;

    function initExportControls() {
        selectedFormat = null;
        if (confirmExportBtn) confirmExportBtn.disabled = true;
        if (nextExportBtn) nextExportBtn.disabled = true;
        formatCards.forEach(card => card.classList.remove('selected'));
        if (tabLinks.length > 0) tabLinks[0].click();
        if (enableSplitting) enableSplitting.checked = true;
        splitCheckboxes.forEach(cb => {
            if (cb.id === 'train-split') {
                cb.checked = true;
                cb.disabled = true;
            } else {
                cb.checked = true;
                cb.disabled = false;
            }
        });
        ratios = { train: 70, test: 15, val: 15 };
        updateRatioInputs();
        updateRatioControls();
        adjustRatios();
        const setupType = config.setupType;
        formatCards.forEach(card => {
            const format = card.dataset.format;
            if ((setupType === "Oriented Bounding Box" && !['CSV', 'YOLO'].includes(format)) ||
                (setupType === "Segmentation" && !['COCO', 'YOLO'].includes(format))) {
                card.style.display = 'none';
            } else {
                card.style.display = '';
            }
        });
        // Check for unannotated images and show warning
        const allCards = document.querySelectorAll('.grid-card');
        const hasUnannotated = Array.from(allCards).some(card => card.dataset.annotated === 'false');
        const warningEl = document.getElementById('export-warning');
        if (hasUnannotated && warningEl) {
            warningEl.style.display = 'block';
            warningEl.innerHTML = '⚠️ Warning: Some images are not annotated or only pre-annotated. Consider completing annotations before exporting.';
        } else if (warningEl) {
            warningEl.style.display = 'none';
        }
    }

    // Initialize export configuration immediately for the inline tab
    initExportControls();

    if (exportBtn) {
        exportBtn.addEventListener('click', () => {
            if (exportModal) exportModal.style.display = 'flex';
            initExportControls();
        });
    }
    if (exportCloseBtn && exportModal) {
        exportCloseBtn.addEventListener('click', () => {
            exportModal.style.display = 'none';
            const warningEl = document.getElementById('export-warning');
            if (warningEl) warningEl.style.display = 'none';
        });
    }
    if (cancelExportBtn && exportModal) {
        cancelExportBtn.addEventListener('click', () => {
            exportModal.style.display = 'none';
            const warningEl = document.getElementById('export-warning');
            if (warningEl) warningEl.style.display = 'none';
        });
    }
    if (nextExportBtn) {
        nextExportBtn.addEventListener('click', () => {
            tabLinks[1].click();
        });
    }
    if (backExportBtn) {
        backExportBtn.addEventListener('click', () => {
            tabLinks[0].click();
        });
    }
    formatCards.forEach(card => {
        card.addEventListener('click', () => {
            formatCards.forEach(c => c.classList.remove('selected'));
            card.classList.add('selected');
            selectedFormat = card.dataset.format;
            if (nextExportBtn) nextExportBtn.disabled = false;
            if (confirmExportBtn) confirmExportBtn.disabled = false;
        });
    });
    const dlRadio = document.getElementById('export-download');
    const pathRadio = document.getElementById('export-path');
    const cardDownload = document.getElementById('save-card-download');
    const cardPath = document.getElementById('save-card-path');

    function syncSaveCardClasses() {
        if (dlRadio && dlRadio.checked) {
            if (cardDownload) cardDownload.classList.add('selected');
            if (cardPath) cardPath.classList.remove('selected');
        } else if (pathRadio && pathRadio.checked) {
            if (cardPath) cardPath.classList.add('selected');
            if (cardDownload) cardDownload.classList.remove('selected');
        }
    }

    if (dlRadio) {
        dlRadio.addEventListener('change', () => {
            const container = document.getElementById('export-path-container');
            if (container) container.style.display = 'none';
            syncSaveCardClasses();
        });
    }
    if (pathRadio) {
        pathRadio.addEventListener('change', () => {
            const container = document.getElementById('export-path-container');
            if (container) container.style.display = 'block';
            syncSaveCardClasses();
        });
    }
    if (confirmExportBtn) {
        confirmExportBtn.addEventListener('click', async () => {
            if (!selectedFormat) {
                alert('Please select an export format');
                return;
            }
            const selectedCheckboxes = document.querySelectorAll('.image-checkbox:checked');
            const imagePaths = Array.from(selectedCheckboxes).map(cb => cb.dataset.path);
            const splitChoices = [];
            const splitRatios = {};
            if (enableSplitting.checked) {
                splitCheckboxes.forEach(checkbox => {
                    if (checkbox.checked) {
                        splitChoices.push(checkbox.value);
                        splitRatios[checkbox.value] = ratios[checkbox.value];
                    }
                });
                if (splitChoices.length === 1 && splitChoices[0] === 'train') {
                    splitRatios.train = 100;
                }
            } else {
                splitChoices.push('train');
                splitRatios.train = 100;
            }
            let data = {
                format: selectedFormat,
                images: imagePaths,
                split_choices: splitChoices,
                split_ratios: splitRatios
            };
            const option = document.querySelector('input[name="export_option"]:checked')?.value || 'download';
            if (option === 'path') {
                const savePath = document.getElementById('export-path-input').value.trim();
                if (!savePath) {
                    alert('Please enter the save path');
                    return;
                }
                data.local_export = true;
                data.export_path = savePath;
            }
            showLoadingOverlay('Exporting...');
            try {
                const response = await fetch(`/annotation/export/${projectName}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(data)
                });
                if (!response.ok) {
                    throw new Error(response.statusText);
                }
                const contentType = response.headers.get('content-type');
                if (contentType && contentType.includes('application/json')) {
                    const result = await response.json();
                    if (result.success) {
                        showSuccessModal(`Export saved to ${result.saved_path}`);
                    } else {
                        throw new Error(result.error || 'Unknown error');
                    }
                } else {
                    const blob = await response.blob();
                    const url = window.URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${projectName}_${selectedFormat}.zip`;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    window.URL.revokeObjectURL(url);
                }
                if (exportModal) exportModal.style.display = 'none';
            } catch (error) {
                console.error('Export error:', error);
                alert('Export failed: ' + error.message);
            } finally {
                hideLoadingOverlay();
            }
        });
    }

    const lazyImages = document.querySelectorAll('.lazy-load');
    const observer = new IntersectionObserver((entries, observer) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                const img = entry.target;
                const markLoaded = () => img.classList.add('loaded');
                img.addEventListener('load', markLoaded, { once: true });
                if (img.complete && img.naturalWidth > 0) markLoaded();
                if (!img.src) {
                    img.src = img.dataset.src;
                    img.onerror = () => {
                        console.error('Failed to load image:', img.dataset.src);
                    };
                }
                observer.unobserve(img);
            }
        });
    }, {
        root: null,
        rootMargin: '100px',
        threshold: 0.1
    });

    lazyImages.forEach(img => {
        observer.observe(img);
    });

    const aiPreannotatorBtn = document.getElementById('ai-preannotator-btn');
    const galleryPreannotateBtn = document.getElementById('gallery-preannotate-btn');
    const aiPreannotatorModal = document.getElementById('ai-preannotator-modal');
    const aiPreannotatorForm = document.getElementById('ai-preannotator-form');
    const closeBtn = aiPreannotatorModal.querySelector('.close-btn');
    const modeButtons = document.querySelectorAll('.mode-btn');
    const modeInput = document.getElementById('mode');
    const modelPathInput = document.getElementById('model-path-input');
    const customModelSelect = document.getElementById('custom-model-select');
    const savedCustomModelsGroup = document.getElementById('saved-custom-models-group');
    const modelPathStatus = document.getElementById('model-path-status');
    const preannotationScopeInfo = document.getElementById('preannotation-scope-info');
    const overwritePreannotationsInput = document.getElementById('overwrite-preannotations');
    const progressWrapper = document.getElementById('preannotation-progress-wrapper');
    const progressFill = document.getElementById('preannotation-progress-fill');
    const progressText = document.getElementById('preannotation-progress-text');
    const errorBox = document.getElementById('preannotation-error-box');
    let statusInterval;
    let validateTimer = null;

    if (galleryPreannotateBtn && aiPreannotatorBtn) {
        galleryPreannotateBtn.addEventListener('click', () => aiPreannotatorBtn.click());
    }

    function getSelectedGalleryImagePaths() {
        return Array.from(document.querySelectorAll('.image-checkbox:checked'))
            .map(cb => cb.dataset.path)
            .filter(Boolean);
    }

    function updateScopeInfo() {
        if (!preannotationScopeInfo) return;
        const selected = getSelectedGalleryImagePaths();
        if (selected.length > 0) {
            preannotationScopeInfo.textContent = `Target: ${selected.length} selected image${selected.length === 1 ? '' : 's'} from gallery`;
            preannotationScopeInfo.classList.add('is-selected');
        } else {
            preannotationScopeInfo.textContent = 'Target: All unannotated images in project';
            preannotationScopeInfo.classList.remove('is-selected');
        }
    }

    function showPreannotationError(msg) {
        if (!errorBox) return;
        if (msg) {
            errorBox.textContent = msg;
            errorBox.style.display = 'block';
        } else {
            errorBox.textContent = '';
            errorBox.style.display = 'none';
        }
    }

    function cleanModelPath(val) {
        return String(val || '').trim().replace(/^["']|["']$/g, '');
    }

    async function validateModelPathInput(saveIfValid = false) {
        if (!modelPathInput || !modelPathStatus) return true;
        const cleaned = cleanModelPath(modelPathInput.value);
        if (cleaned !== modelPathInput.value) {
            modelPathInput.value = cleaned;
        }
        if (!cleaned) {
            modelPathStatus.style.display = 'none';
            modelPathStatus.textContent = '';
            modelPathStatus.className = 'model-path-status';
            return true;
        }
        try {
            const response = await fetch('/annotation/validate_model_path', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model_path: cleaned, save: saveIfValid })
            });
            const data = await response.json();
            modelPathStatus.style.display = 'block';
            if (data.valid) {
                modelPathStatus.className = 'model-path-status valid';
                modelPathStatus.textContent = data.preset
                    ? `Preset model: ${data.name}`
                    : `Model found: ${data.name}`;
                if (saveIfValid && !data.preset) {
                    loadSavedCustomModels();
                }
                return true;
            } else {
                modelPathStatus.className = 'model-path-status invalid';
                modelPathStatus.textContent = data.error || 'Model file not found';
                return false;
            }
        } catch (err) {
            console.warn('Model path validation failed:', err);
            return true;
        }
    }

    async function loadSavedCustomModels() {
        if (!savedCustomModelsGroup) return;
        try {
            const response = await fetch('/annotation/custom_models');
            const data = await response.json();
            savedCustomModelsGroup.innerHTML = '';
            if (data.success && Array.isArray(data.models) && data.models.length > 0) {
                data.models.forEach(model => {
                    const opt = document.createElement('option');
                    opt.value = model.path;
                    opt.textContent = model.exists
                        ? `${model.name} (${model.source === 'local' ? 'local' : 'saved'})`
                        : `${model.name} (missing)`;
                    opt.disabled = !model.exists;
                    savedCustomModelsGroup.appendChild(opt);
                });
                savedCustomModelsGroup.style.display = '';
            } else {
                savedCustomModelsGroup.style.display = 'none';
            }
        } catch (err) {
            console.warn('Failed to load custom models:', err);
        }
    }

    if (customModelSelect && modelPathInput) {
        customModelSelect.addEventListener('change', () => {
            if (customModelSelect.value) {
                modelPathInput.value = customModelSelect.value;
                showPreannotationError('');
                validateModelPathInput(false);
            }
        });
    }

    if (modelPathInput) {
        modelPathInput.addEventListener('input', () => {
            showPreannotationError('');
            clearTimeout(validateTimer);
            validateTimer = setTimeout(() => validateModelPathInput(false), 300);
        });
        modelPathInput.addEventListener('blur', () => {
            clearTimeout(validateTimer);
            validateModelPathInput(true);
        });
    }

    async function checkPreannotationStatus() {
        const response = await fetch(`/annotation/check_preannotation_status?project_name=${encodeURIComponent(config.projectName)}`);
        const data = await response.json();
        return {
            status: data.status || 'not_started',
            progress: Number(data.progress || 0),
            error: data.error || null
        };
    }

    function updateUI(status, progress = 0, errorMsg = null) {
        const applyButton = aiPreannotatorForm.querySelector('.create-btn');
        const pct = Math.max(0, Math.min(100, Math.round(progress)));

        if (status === 'running') {
            applyButton.disabled = true;
            applyButton.textContent = `Processing (${pct}%)...`;
            if (progressWrapper) progressWrapper.style.display = 'block';
            if (progressFill) progressFill.style.width = `${pct}%`;
            if (progressText) progressText.textContent = `${pct}%`;
            showPreannotationError('');
        } else {
            applyButton.disabled = false;
            applyButton.textContent = 'Apply';
            if (progressWrapper) progressWrapper.style.display = 'none';
            if (status === 'failed' && errorMsg) {
                showPreannotationError(errorMsg);
            }
            if (statusInterval) {
                clearInterval(statusInterval);
                statusInterval = null;
            }
        }
    }

    function startStatusPolling() {
        if (statusInterval) clearInterval(statusInterval);
        statusInterval = setInterval(async () => {
            try {
                const state = await checkPreannotationStatus();
                updateUI(state.status, state.progress, state.error);
                if (state.status !== 'running') {
                    clearInterval(statusInterval);
                    statusInterval = null;
                    if (state.status === 'completed') {
                        showSuccessModal('Pre-annotation completed successfully');
                        aiPreannotatorModal.style.display = 'none';
                        setTimeout(() => location.reload(), 1500);
                    } else if (state.status === 'failed') {
                        showPreannotationError(state.error || 'Pre-annotation failed. Check server logs for details.');
                    }
                }
            } catch (err) {
                console.error('Status polling error:', err);
            }
        }, 1500);
    }

    aiPreannotatorBtn.addEventListener('click', async () => {
        aiPreannotatorModal.style.display = 'flex';
        updateScopeInfo();
        showPreannotationError('');
        loadSavedCustomModels();
        if (modelPathInput && modelPathInput.value.trim()) {
            validateModelPathInput(false);
        }
        try {
            const state = await checkPreannotationStatus();
            updateUI(state.status, state.progress, state.error);
            if (state.status === 'running') {
                startStatusPolling();
            }
            const response = await fetch('/annotation/check_gpu');
            const data = await response.json();
            const processingUnitSelect = document.getElementById('processing-unit');
            const cpuWarning = document.getElementById('cpu-warning');
            if (data.success && data.has_gpu) {
                processingUnitSelect.value = 'cuda';
                processingUnitSelect.disabled = false;
                cpuWarning.style.display = 'none';
            } else {
                processingUnitSelect.value = 'cpu';
                processingUnitSelect.disabled = true;
                cpuWarning.style.display = 'block';
            }
        } catch (error) {
            console.error('Error checking status or GPU:', error);
        }
    });

    closeBtn.addEventListener('click', () => {
        aiPreannotatorModal.style.display = 'none';
        if (statusInterval) {
            clearInterval(statusInterval);
            statusInterval = null;
        }
    });

    modeButtons.forEach(button => {
        button.addEventListener('click', () => {
            modeButtons.forEach(btn => btn.classList.remove('active'));
            button.classList.add('active');
            const mode = button.dataset.mode;
            modeInput.value = mode;
            showPreannotationError('');
            if (mode === 'custom-model') {
                document.getElementById('custom-model-path').style.display = 'block';
                document.getElementById('zero-shot-options').style.display = 'none';
                loadSavedCustomModels();
                validateModelPathInput(false);
            } else {
                document.getElementById('custom-model-path').style.display = 'none';
                document.getElementById('zero-shot-options').style.display = 'block';
            }
        });
    });

    aiPreannotatorForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        showPreannotationError('');

        const mode = modeInput.value;
        if (mode === 'custom-model' && modelPathInput && modelPathInput.value.trim()) {
            const isValid = await validateModelPathInput(true);
            if (!isValid) {
                showPreannotationError(modelPathStatus?.textContent || 'Invalid custom model path.');
                return;
            }
        }

        const applyButton = aiPreannotatorForm.querySelector('.create-btn');
        applyButton.disabled = true;
        applyButton.textContent = 'Starting...';
        const formData = new FormData();
        formData.append('mode', mode);
        formData.append('project_name', projectName);

        if (mode === 'zero-shot') {
            const dinoModel = document.getElementById('dino-model').value;
            formData.append('dino_model', dinoModel);
            formData.append('open_vocab_model', dinoModel);
        } else if (mode === 'custom-model') {
            const modelPath = modelPathInput ? cleanModelPath(modelPathInput.value) : '';
            const presetModel = customModelSelect ? customModelSelect.value.trim() : '';
            formData.append('model_path', modelPath || presetModel || 'yolov10x.pt');
        }

        const selectedPaths = getSelectedGalleryImagePaths();
        if (selectedPaths.length > 0) {
            formData.append('image_paths', JSON.stringify(selectedPaths));
        }
        if (overwritePreannotationsInput && overwritePreannotationsInput.checked) {
            formData.append('overwrite_preannotations', 'true');
        }

        const processingUnit = document.getElementById('processing-unit').value;
        formData.append('processing_unit', processingUnit);
        const boxThreshold = document.getElementById('box-threshold').value;
        formData.append('box_threshold', boxThreshold);
        try {
            const response = await fetch('/annotation/ai_preannotator_config', {
                method: 'POST',
                body: formData
            });
            const result = await response.json();
            if (response.ok && result.success) {
                updateUI('running', 0, null);
                startStatusPolling();
            } else {
                const errMsg = result.detail || result.error || 'Failed to start pre-annotation';
                showPreannotationError(errMsg);
                updateUI('not_started');
            }
        } catch (error) {
            console.error('Error running pre-annotation:', error);
            showPreannotationError(`Error running pre-annotation: ${error.message}`);
            updateUI('not_started');
        }
    });

    const blindTrustBtn = document.getElementById('ai-blind-trust');
    const blindTrustModal = document.getElementById('blind-trust-modal');
    const blindTrustForm = document.getElementById('blind-trust-form');
    const blindTrustCloseBtn = blindTrustModal.querySelector('.close-btn');
    let blindTrustStatusInterval;

    async function checkBlindTrustStatus() {
        const response = await fetch(`/annotation/check_blind_trust_status?project_name=${projectName}`);
        const data = await response.json();
        return data.status;
    }

    function updateBlindTrustUI(status) {
        const applyButton = blindTrustForm.querySelector('.create-btn');

        if (status === 'running') {
            applyButton.disabled = true;
            applyButton.textContent = 'Processing...';
        } else {
            applyButton.disabled = false;
            applyButton.textContent = 'Apply';
            if (blindTrustStatusInterval) {
                clearInterval(blindTrustStatusInterval);
                blindTrustStatusInterval = null;
            }
        }
    }

    blindTrustBtn.addEventListener('click', async () => {
        blindTrustModal.style.display = 'flex';
        try {
            const status = await checkBlindTrustStatus();
            updateBlindTrustUI(status);
            if (status === 'running' && !blindTrustStatusInterval) {
                blindTrustStatusInterval = setInterval(async () => {
                    const newStatus = await checkBlindTrustStatus();
                    updateBlindTrustUI(newStatus);
                    if (newStatus !== 'running') {
                        clearInterval(blindTrustStatusInterval);
                        blindTrustStatusInterval = null;
                        if (newStatus === 'completed') {
                            showSuccessModal('Blind Trust completed successfully');
                            blindTrustModal.style.display = 'none';
                            setTimeout(() => location.reload(), 3000);
                        } else if (newStatus === 'failed') {
                            alert('Blind Trust failed');
                        }
                    }
                }, 2000);
            }
        } catch (error) {
            console.error('Error checking blind trust status:', error);
        }
    });

    blindTrustCloseBtn.addEventListener('click', () => {
        blindTrustModal.style.display = 'none';
        if (blindTrustStatusInterval) {
            clearInterval(blindTrustStatusInterval);
            blindTrustStatusInterval = null;
        }
    });

    blindTrustForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        const applyButton = blindTrustForm.querySelector('.create-btn');
        applyButton.disabled = true;
        applyButton.textContent = 'Processing...';
        const formData = new FormData();
        formData.append('project_name', projectName);
        const confidenceThreshold = document.getElementById('confidence-threshold').value;
        formData.append('confidence_threshold', confidenceThreshold);
        try {
            const response = await fetch('/annotation/blind_trust', {
                method: 'POST',
                body: formData
            });
            const result = await response.json();
            if (result.success) {
                blindTrustStatusInterval = setInterval(async () => {
                    const newStatus = await checkBlindTrustStatus();
                    updateBlindTrustUI(newStatus);
                    if (newStatus !== 'running') {
                        clearInterval(blindTrustStatusInterval);
                        blindTrustStatusInterval = null;
                        if (newStatus === 'completed') {
                            showSuccessModal('Blind Trust completed successfully');
                            blindTrustModal.style.display = 'none';
                            setTimeout(() => location.reload(), 3000);
                        } else if (newStatus === 'failed') {
                            alert('Blind Trust failed');
                        }
                    }
                }, 2000);
            } else {
                alert(`Failed to start Blind Trust: ${result.error || 'Unknown error'}`);
                updateBlindTrustUI('not_started');
            }
        } catch (error) {
            console.error('Error running Blind Trust:', error);
            alert(`Error running Blind Trust: ${error.message}`);
            updateBlindTrustUI('not_started');
        }
    });

    window.addEventListener('resize', () => {
        if (currentImage) {
            resizeCanvas();
        }
    });

    setAnnotationCache({});
    console.log('Annotation Cache Cleared on Load');

    function addSparkles() {
        if (!aiPreannotatorBtn) return;
        const sparkle = document.createElement('span');
        sparkle.className = 'sparkle';
        sparkle.style.left = `${Math.random() * 100}%`;
        sparkle.style.animationDelay = `${Math.random() * 1}s`;
        aiPreannotatorBtn.appendChild(sparkle);
        setTimeout(() => sparkle.remove(), 2000);
    }

    setInterval(addSparkles, 500);
});

export function updateClassTags() {
    if (setupType !== 'Classification') return;
    const container = document.getElementById('class-tags-container');
    if (!container) return;

    const left = document.getElementById('available-classes');
    const right = document.getElementById('selected-classes');
    if (!left || !right) return;

    left.innerHTML = '';
    right.innerHTML = '';

    const available = Object.keys(classColors).filter(cls => cls !== selectedLabel);
    available.forEach(cls => {
        const tag = document.createElement('span');
        tag.className = 'class-tag';
        tag.dataset.class = cls;
        tag.style.backgroundColor = classColors[cls];
        tag.textContent = cls;

        const plus = document.createElement('button');
        plus.textContent = '+';
        plus.className = 'add-btn';
        plus.addEventListener('click', () => {
            pushToUndoStack();
            // `annotations` is an imported ES-module binding: mutate it, never reassign.
            annotations.splice(0, annotations.length, { type: 'classification', label: cls });
            setSelectedLabel(cls);
            updateClassTags();
            drawImage(); // Redraw if needed, though no visual annotations
        });
        tag.appendChild(plus);
        left.appendChild(tag);
    });

    if (selectedLabel) {
        const tag = document.createElement('span');
        tag.className = 'class-tag selected-label';
        tag.dataset.class = selectedLabel;
        tag.style.backgroundColor = classColors[selectedLabel];
        tag.textContent = selectedLabel;

        const minus = document.createElement('button');
        minus.textContent = '-';
        minus.className = 'remove-btn';
        minus.addEventListener('click', () => {
            pushToUndoStack();
            annotations.length = 0;
            setSelectedLabel(null);
            updateClassTags();
            drawImage();
        });
        tag.appendChild(minus);
        right.appendChild(tag);
    }
}
