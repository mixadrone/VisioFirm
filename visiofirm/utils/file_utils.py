import json
import os
import hashlib
import unicodedata
import yaml
from rapidfuzz.distance import Levenshtein
from PIL import Image
import logging

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

_WINDOWS_RESERVED_NAMES = {
    'CON', 'PRN', 'AUX', 'NUL',
    *(f'COM{i}' for i in range(1, 10)),
    *(f'LPT{i}' for i in range(1, 10)),
}


def safe_filename(filename, fallback=True):
    """Return a file name that is safe to join onto a directory.

    Behaves like ``werkzeug.utils.secure_filename`` for ASCII names, so files
    imported before this function existed keep the same stored names, but keeps
    non-ASCII letters and digits (e.g. Cyrillic) instead of dropping them.
    When nothing usable remains, returns a stable hash-based name if
    ``fallback`` is true, otherwise an empty string.
    """
    original = str(filename)
    filename = unicodedata.normalize('NFC', str(filename))
    for sep in (os.sep, os.path.altsep, '/', '\\'):
        if sep:
            filename = filename.replace(sep, ' ')
    filename = '_'.join(filename.split())
    filename = ''.join(ch for ch in filename if ch.isalnum() or ch in '_.-')
    filename = filename.strip('._')
    if filename and filename.split('.')[0].upper() in _WINDOWS_RESERVED_NAMES:
        filename = f'_{filename}'
    if not filename and fallback and original:
        digest = hashlib.sha1(original.encode('utf-8', 'surrogatepass')).hexdigest()[:12]
        filename = f'file_{digest}'
    return filename


def is_valid_image(file_path):
    """Verify if the file is a valid image."""
    try:
        with Image.open(file_path) as img:
            img.verify()  # Verify image integrity
        return True
    except Exception as e:
        logger.error(f"Invalid image detected: {file_path}, error: {e}")
        return False

class CocoAnnotationParser:
    def __init__(self, coco_json_path):
        with open(coco_json_path, 'r') as f:
            self.coco_data = json.load(f)
        self.categories = {cat['id']: cat['name'] for cat in self.coco_data.get('categories', [])}
        self.images_dict = {img['id']: img['file_name'] for img in self.coco_data.get('images', [])}
        self.annotations_by_image = {}
        for anno in self.coco_data.get('annotations', []):
            image_id = anno['image_id']
            if image_id not in self.annotations_by_image:
                self.annotations_by_image[image_id] = []
            self.annotations_by_image[image_id].append(anno)
        logger.info(f"Initialized COCO parser for {coco_json_path}")

    def get_annotations_for_image(self, image_file_name):
        for img_id, file_name in self.images_dict.items():
            if file_name == image_file_name:
                if img_id in self.annotations_by_image:
                    annotations = [
                        {
                            'category_name': self.categories.get(anno['category_id'], 'unknown'),
                            'bbox': anno.get('bbox'),
                            'segmentation': anno.get('segmentation')
                        } for anno in self.annotations_by_image[img_id]
                    ]
                    #logger.info(f"Retrieved {len(annotations)} COCO annotations for {image_file_name}")
                    return annotations
                else:
                    logger.info(f"No COCO annotations found for {image_file_name}")
                    return []
        logger.info(f"Image {image_file_name} not found in COCO annotations")
        return []

def is_coco_json(path):
    """Return True if the JSON file looks like a COCO annotation file."""
    try:
        with open(path, 'r', encoding='utf-8') as f:
            data = json.load(f)
    except (OSError, ValueError):
        return False
    return isinstance(data, dict) and isinstance(data.get('images'), list) and isinstance(data.get('annotations'), list)


def is_yolo_yaml(path):
    """Return True if the YAML file looks like a YOLO dataset config (has class names)."""
    try:
        with open(path, 'r', encoding='utf-8') as f:
            data = yaml.safe_load(f)
    except (OSError, yaml.YAMLError):
        return False
    return isinstance(data, dict) and isinstance(data.get('names'), (list, dict)) and len(data['names']) > 0


def parse_yolo_line(line):
    """Split a YOLO label line into (fields, confidence).

    Standard YOLO lines always have an odd number of fields (bbox: 5, OBB: 9,
    polygon: 1 + 2k). Prediction exports (e.g. Ultralytics ``save_conf=True``)
    append a confidence value, making the count even; it is split off and
    returned separately (None when absent).
    """
    parts = line.strip().split()
    confidence = None
    if len(parts) >= 6 and len(parts) % 2 == 0:
        try:
            confidence = float(parts[-1])
        except ValueError:
            confidence = None
        parts = parts[:-1]
    return parts, confidence


def split_yolo_line(line):
    """Split a YOLO label line, dropping a trailing confidence column if present."""
    return parse_yolo_line(line)[0]


class YoloAnnotationParser:
    def __init__(self, yaml_path, images_dir=None):
        with open(yaml_path, 'r') as f:
            self.yaml_data = yaml.safe_load(f)
        self.classes = self.yaml_data.get('names', [])
        self.images_dir = images_dir
        logger.info(f"Initialized YOLO parser for {yaml_path}" + (f" with images_dir={images_dir}" if images_dir else ""))

    def get_annotations_for_image(self, image_file_name):
        txt_base = os.path.splitext(image_file_name)[0] + '.txt'
        if self.images_dir:
            txt_file = os.path.join(self.images_dir, txt_base)
        else:
            # For existing project: Assumes txt in annotation dir; but since parse_and_add_annotations walks temp_dir, it can pass full txt paths if needed.
            # For simplicity: Return empty if no dir (handled in parse_and_add_annotations by checking existence)
            logger.warning(f"No images_dir provided for YOLO; cannot locate {txt_base} without path")
            return []
        
        if os.path.exists(txt_file):
            annotations = []
            with open(txt_file, 'r') as f:
                for line in f:
                    parts, confidence = parse_yolo_line(line)
                    if not parts:
                        continue
                    if len(parts) < 5:
                        logger.warning(f"Invalid YOLO annotation line in {txt_file}: {line.strip()}")
                        continue
                    count_before = len(annotations)
                    class_id = int(parts[0])
                    if 0 <= class_id < len(self.classes):
                        class_name = self.classes[class_id]
                        if len(parts) == 5:
                            x_center, y_center, w, h = map(float, parts[1:5])
                            annotations.append({
                                'category_name': class_name,
                                'bbox_norm': [x_center, y_center, w, h],
                                'obbox': None,
                                'segmentation': None
                            })
                        elif len(parts) == 9:
                            points = list(map(float, parts[1:9]))
                            annotations.append({
                                'category_name': class_name,
                                'bbox_norm': None,
                                'obbox': points,
                                'segmentation': None
                            })
                        elif len(parts) > 5 and (len(parts) - 1) % 2 == 0:
                            points = list(map(float, parts[1:]))
                            annotations.append({
                                'category_name': class_name,
                                'bbox_norm': None,
                                'obbox': None,
                                'segmentation': points
                            })
                    if len(annotations) > count_before:
                        annotations[-1]['confidence'] = confidence
            #logger.info(f"Retrieved {len(annotations)} YOLO annotations for {image_file_name}")
            return annotations
        logger.info(f"No YOLO annotations found for {image_file_name}")
        return []

class NameMatcher:
    def __init__(self, project_classes, similarity_threshold=0.85):
        self.project_classes = [cls.strip() for cls in project_classes if cls.strip()]
        self.similarity_threshold = similarity_threshold
        logger.info(f"Initialized NameMatcher with {len(self.project_classes)} project classes")

    def match(self, annotation_class):
        if not annotation_class or not self.project_classes:
            logger.warning("No annotation class or project classes provided for matching")
            return None

        annotation_class = annotation_class.strip()
        best_match = None
        best_similarity = 0.0

        for project_class in self.project_classes:
            distance = Levenshtein.distance(annotation_class.lower(), project_class.lower())
            max_len = max(len(annotation_class), len(project_class))
            if max_len == 0:
                continue
            similarity = 1.0 - (distance / max_len)

            if similarity > best_similarity and similarity >= self.similarity_threshold:
                best_similarity = similarity
                best_match = project_class

        #logger.info(f"Matched '{annotation_class}' to '{best_match}' with similarity {best_similarity}")
        return best_match