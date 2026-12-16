import { uploadFiles } from './chunkedUpload.js';

// Keep module-level reference to the latest active uploadId for legacy callers
let storedUploadId = null;

// Helper to read all directory entries, handling pagination
async function readAllDirectoryEntries(directoryReader) {
    const entries = [];
    try {
        while (true) {
            const batch = await new Promise((resolve, reject) =>
                directoryReader.readEntries(resolve, reject)
            );
            if (batch.length === 0) break;
            entries.push(...batch);
        }
    } catch (error) {
        console.error('Error reading directory entries:', error);
    }
    return entries;
}

// Process directory recursively, preserving full path
async function processDirectoryEntry(directoryEntry, basePath = '', fileList = []) {
    const currentPath = basePath ? `${basePath}/${directoryEntry.name}` : directoryEntry.name;
    try {
        if (directoryEntry.isFile) {
            const file = await new Promise((resolve, reject) =>
                directoryEntry.file(resolve, reject)
            );
            // Assign webkitRelativePath to preserve folder structure
            Object.defineProperty(file, 'webkitRelativePath', {
                value: currentPath,
                writable: false
            });
            fileList.push(file);
        } else if (directoryEntry.isDirectory) {
            const directoryReader = directoryEntry.createReader();
            const entries = await readAllDirectoryEntries(directoryReader);
            for (const entry of entries) {
                await processDirectoryEntry(entry, currentPath, fileList);
            }
        }
    } catch (error) {
        console.error(`Error processing entry at ${currentPath}:`, error);
    }
    return fileList;
}

// Collect all files from DataTransfer, handling files and directories
async function getAllFilesFromTransfer(dataTransfer) {
    const files = [];
    const items = Array.from(dataTransfer.items);

    await Promise.all(items.map(async (item) => {
        if (item.kind !== 'file') return;
        const entry = item.webkitGetAsEntry?.();
        try {
            if (entry?.isFile) {
                const file = await new Promise((resolve, reject) =>
                    entry.file(resolve, reject)
                );
                files.push(file);
            } else if (entry?.isDirectory) {
                const dirFiles = await processDirectoryEntry(entry);
                files.push(...dirFiles);
            } else {
                const file = item.getAsFile();
                if (file) files.push(file);
            }
        } catch (error) {
            console.warn('Error processing transfer item:', error);
        }
    }));

    // Fallback for browsers with limited API support
    if (files.length === 0 && dataTransfer.files.length > 0) {
        return Array.from(dataTransfer.files);
    }

    return files;
}

// Extensions relevant to the labeling workflow; everything else
// (e.g. .geojson, .csv, .log) is dropped before upload.
const VALID_EXT = ['.webp', '.jpg', '.jpeg', '.png', '.avif'];
const VIDEO_EXT = ['.mp4', '.avi', '.mov', '.mkv'];
const COMPRESSED_EXT = ['.zip', '.tar', '.gz', '.rar'];
const ANNOTATION_EXT = ['.txt', '.json', '.yaml', '.yml'];
const RELEVANT_EXT = [...VALID_EXT, ...VIDEO_EXT, ...COMPRESSED_EXT, ...ANNOTATION_EXT];

function fileExt(file) {
    return file.name.toLowerCase().match(/\.[0-9a-z]+$/)?.[0] || '';
}

function getFileKey(file) {
    return `${file.webkitRelativePath || file.name}::${file.size}`;
}

function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// Keep only files that take part in labeling (images, videos, archives, annotations)
export function filterRelevantFiles(files) {
    return files.filter(file => RELEVANT_EXT.includes(fileExt(file)));
}

// Display file list, including images, archives, and annotations
export function showFileList(files, listElement, dropIcon, compressMsg, options = {}) {
    const { onRemove, onClear, isUploading = false, statusNote = '' } = options;
    listElement.innerHTML = '';
    const hasCompressed = files.some(file => COMPRESSED_EXT.includes(fileExt(file)));
    const validFiles = filterRelevantFiles(files);

    if (validFiles.length > 0) {
        listElement.style.display = 'block';

        const header = document.createElement('div');
        header.className = 'file-list-header';

        const countSpan = document.createElement('span');
        countSpan.className = 'file-list-count';
        countSpan.textContent = `${validFiles.length} ${validFiles.length === 1 ? 'file' : 'files'} queued`;
        if (statusNote) {
            countSpan.textContent += ` (${statusNote})`;
        }
        header.appendChild(countSpan);

        if (onClear) {
            const clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = 'file-list-clear-btn';
            clearBtn.textContent = 'Clear all';
            clearBtn.disabled = isUploading;
            clearBtn.addEventListener('click', onClear);
            header.appendChild(clearBtn);
        }

        listElement.appendChild(header);

        const itemsContainer = document.createElement('div');
        itemsContainer.className = 'file-list-items';

        validFiles.forEach((file, index) => {
            const item = document.createElement('div');
            item.className = 'file-list-item';

            const nameSpan = document.createElement('span');
            nameSpan.className = 'file-list-name';
            const displayName = file.webkitRelativePath || file.name;
            nameSpan.textContent = displayName;
            nameSpan.title = displayName;

            const metaSpan = document.createElement('span');
            metaSpan.className = 'file-list-meta';

            const sizeSpan = document.createElement('span');
            sizeSpan.className = 'file-list-size';
            sizeSpan.textContent = formatFileSize(file.size);
            metaSpan.appendChild(sizeSpan);

            if (onRemove) {
                const removeBtn = document.createElement('button');
                removeBtn.type = 'button';
                removeBtn.className = 'file-list-remove-btn';
                removeBtn.innerHTML = '&times;';
                removeBtn.title = 'Remove file';
                removeBtn.disabled = isUploading;
                removeBtn.addEventListener('click', () => onRemove(index));
                metaSpan.appendChild(removeBtn);
            }

            item.appendChild(nameSpan);
            item.appendChild(metaSpan);
            itemsContainer.appendChild(item);
        });

        listElement.appendChild(itemsContainer);
        dropIcon?.classList.add('loaded');
        if (compressMsg) {
            compressMsg.style.display = hasCompressed ? 'block' : 'none';
        }
    } else {
        listElement.style.display = 'none';
        dropIcon?.classList.remove('loaded');
        if (compressMsg) {
            compressMsg.style.display = 'none';
        }
    }
}

// Initialize drop zone with cumulative file queue and deferred chunked upload
export function initDropZone(dropZone, fileInput, fileList, dropIcon, compressMsg, progressContainer, submitBtn, isImportModal = false) {
    let queuedFiles = [];
    let instanceUploadId = null;
    let isUploading = false;
    let lastStatusNote = '';

    // Create a separate file-only input because the existing input uses webkitdirectory
    let filesPickerInput = dropZone.parentElement?.querySelector('.vf-files-picker-input');
    if (!filesPickerInput) {
        filesPickerInput = document.createElement('input');
        filesPickerInput.type = 'file';
        filesPickerInput.multiple = true;
        filesPickerInput.accept = fileInput.accept;
        filesPickerInput.className = 'vf-files-picker-input';
        filesPickerInput.style.display = 'none';
        fileInput.parentNode?.insertBefore(filesPickerInput, fileInput.nextSibling);
    }

    // Add Browse Files / Browse Folder action buttons inside the drop zone
    if (!dropZone.querySelector('.drop-zone-actions')) {
        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'drop-zone-actions';

        const browseFilesBtn = document.createElement('button');
        browseFilesBtn.type = 'button';
        browseFilesBtn.className = 'drop-zone-browse-btn';
        browseFilesBtn.innerHTML = '<i class="fa-regular fa-images"></i> Browse Files';
        browseFilesBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!isUploading) filesPickerInput.click();
        });

        const browseFolderBtn = document.createElement('button');
        browseFolderBtn.type = 'button';
        browseFolderBtn.className = 'drop-zone-browse-btn';
        browseFolderBtn.innerHTML = '<i class="fa-regular fa-folder-open"></i> Browse Folder';
        browseFolderBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!isUploading) fileInput.click();
        });

        actionsDiv.appendChild(browseFilesBtn);
        actionsDiv.appendChild(browseFolderBtn);

        const anchor = compressMsg && compressMsg.parentNode === dropZone ? compressMsg : null;
        dropZone.insertBefore(actionsDiv, anchor);
    }

    function syncFileInput() {
        try {
            const dt = new DataTransfer();
            queuedFiles.forEach(f => dt.items.add(f));
            fileInput.files = dt.files;
        } catch {
            // Some browsers restrict programmatic assignment on webkitdirectory inputs
        }
    }

    function syncSubmitButton() {
        if (submitBtn && isImportModal) {
            submitBtn.disabled = isUploading || queuedFiles.length === 0;
        }
    }

    function renderList() {
        showFileList(queuedFiles, fileList, dropIcon, compressMsg, {
            isUploading,
            statusNote: lastStatusNote,
            onRemove: (index) => {
                if (isUploading) return;
                queuedFiles.splice(index, 1);
                instanceUploadId = null;
                storedUploadId = null;
                lastStatusNote = '';
                syncFileInput();
                syncSubmitButton();
                renderList();
            },
            onClear: () => {
                if (isUploading) return;
                resetState();
            }
        });
    }

    function resetState() {
        queuedFiles = [];
        instanceUploadId = null;
        storedUploadId = null;
        isUploading = false;
        lastStatusNote = '';
        fileInput.value = '';
        filesPickerInput.value = '';
        syncFileInput();
        progressContainer.innerHTML = '';
        syncSubmitButton();
        renderList();
    }

    const handleFiles = async (allFiles) => {
        if (isUploading) return;
        const files = filterRelevantFiles(allFiles);
        const skipped = allFiles.length - files.length;
        if (skipped > 0) {
            console.info(`Import: skipped ${skipped} file(s) not related to labeling`);
        }
        if (files.length === 0) {
            if (queuedFiles.length === 0) {
                progressContainer.innerHTML = '<p class="error">No supported files selected</p>';
            }
            return;
        }

        const existingKeys = new Set(queuedFiles.map(getFileKey));
        let addedCount = 0;
        let duplicateCount = 0;

        for (const file of files) {
            const key = getFileKey(file);
            if (existingKeys.has(key)) {
                duplicateCount++;
            } else {
                existingKeys.add(key);
                queuedFiles.push(file);
                addedCount++;
            }
        }

        if (addedCount > 0) {
            instanceUploadId = null;
            storedUploadId = null;
            progressContainer.innerHTML = '';
        }

        if (duplicateCount > 0) {
            lastStatusNote = `${duplicateCount} duplicate${duplicateCount === 1 ? '' : 's'} skipped`;
        } else {
            lastStatusNote = '';
        }

        syncFileInput();
        syncSubmitButton();
        renderList();
    };

    async function uploadQueuedFiles() {
        if (queuedFiles.length === 0) {
            return null;
        }
        if (instanceUploadId) {
            storedUploadId = instanceUploadId;
            return instanceUploadId;
        }

        isUploading = true;
        if (submitBtn) submitBtn.disabled = true;
        renderList();
        createProgressBars(queuedFiles, progressContainer);

        try {
            const endpoint = isImportModal ? '/import_images' : '/create_project';
            const uploadId = await uploadFiles(queuedFiles, endpoint, {}, updateProgress);
            instanceUploadId = uploadId;
            storedUploadId = uploadId;

            progressContainer.querySelectorAll('.progress').forEach(progress => {
                progress.style.width = '100%';
            });
            const status = document.createElement('p');
            status.className = 'upload-success';
            status.textContent = 'Upload complete! Finalizing import...';
            progressContainer.appendChild(status);
            return uploadId;
        } catch (error) {
            console.error('Upload failed:', error);
            progressContainer.innerHTML = '<p class="error">Upload failed. Your file list was preserved — please try again.</p>';
            throw error;
        } finally {
            isUploading = false;
            syncSubmitButton();
            renderList();
        }

        function updateProgress(fileProgress) {
            fileProgress.forEach(({ uploaded, total }, fileName) => {
                const progressElement = document.getElementById(`progress-${fileName.replace(/\W/g, '_')}`);
                if (progressElement) {
                    progressElement.style.width = `${(uploaded / total) * 100}%`;
                }
            });
        }
    }

    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('dragover');
    });

    dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('dragover');
    });

    dropZone.addEventListener('drop', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.remove('dragover');

        try {
            const files = await getAllFilesFromTransfer(e.dataTransfer);
            await handleFiles(files);
        } catch (error) {
            console.error('Drop processing error:', error);
            progressContainer.innerHTML = `<p class="error">Failed to process dropped files: ${error.message}</p>`;
        }
    });

    fileInput.addEventListener('change', async () => {
        if (fileInput.files.length > 0) {
            const selected = Array.from(fileInput.files);
            fileInput.value = '';
            await handleFiles(selected);
        }
    });

    filesPickerInput.addEventListener('change', async () => {
        if (filesPickerInput.files.length > 0) {
            const selected = Array.from(filesPickerInput.files);
            filesPickerInput.value = '';
            await handleFiles(selected);
        }
    });

    return {
        uploadQueuedFiles,
        getFiles: () => [...queuedFiles],
        getStoredUploadId: () => instanceUploadId,
        reset: resetState
    };
}

// Initialize import modal with consistent behavior
export function initImportModal(modal, form, dropZone, fileInput, fileList, closeBtn, compressMsg, progressContainer, submitBtn, enableDragDetection = false) {
    const modalState = {
        openedByDrag: false,
        hasDroppedFiles: false,
        dragTimer: null
    };

    const dropZoneController = initDropZone(
        dropZone,
        fileInput,
        fileList,
        dropZone.querySelector('.drop-icon'),
        compressMsg,
        progressContainer,
        submitBtn,
        true
    );

    closeBtn.addEventListener('click', () => {
        modal.style.display = 'none';
        resetModalState();
        fetch('/cleanup_chunks', { method: 'POST' });
    });

    if (enableDragDetection) {
        document.addEventListener('dragover', (e) => {
            if (e.dataTransfer.types.includes('Files')) {
                clearTimeout(modalState.dragTimer);
                if (modal.style.display !== 'flex') {
                    modal.style.display = 'flex';
                    dropZone.classList.add('dragover');
                    modalState.openedByDrag = true;
                    modalState.hasDroppedFiles = false;
                    submitBtn.disabled = dropZoneController.getFiles().length === 0;
                }
            }
        });

        document.addEventListener('dragleave', (e) => {
            if (e.relatedTarget === null && modalState.openedByDrag && !modalState.hasDroppedFiles) {
                modalState.dragTimer = setTimeout(() => {
                    modal.style.display = 'none';
                    resetModalState();
                }, 100);
            }
        });

        document.addEventListener('drop', () => {
            modalState.hasDroppedFiles = true;
        });
    }

    function resetModalState() {
        dropZoneController.reset();
        modalState.openedByDrag = false;
        modalState.hasDroppedFiles = false;
        dropZone.classList.remove('dragover');
    }

    return {
        reset: resetModalState,
        uploadQueuedFiles: dropZoneController.uploadQueuedFiles,
        getFiles: dropZoneController.getFiles,
        getStoredUploadId: dropZoneController.getStoredUploadId
    };
}

// Create progress bars for uploaded files
function createProgressBars(files, container) {
    container.innerHTML = files.map(file => `
        <div class="progress-container">
            <div class="file-progress">${file.webkitRelativePath || file.name}</div>
            <div class="progress-bar">
                <div class="progress" id="progress-${file.name.replace(/\W/g, '_')}"></div>
            </div>
        </div>
    `).join('');
}

export function getStoredUploadId() {
    return storedUploadId;
}

export function clearStoredData() {
    storedUploadId = null;
}
