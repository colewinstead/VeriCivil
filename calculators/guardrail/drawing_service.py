"""Transport for the upstream Guardrail drawing and LandXML modules."""

from hashlib import sha256
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree.ElementTree import ParseError

from guardrail_design import DividedLayout, PlacementMode
from guardrail_drawing import drawing_inputs, standalone_placement
from guardrail_dxf import export_guardrail_dxf
from guardrail_landxml import load_alignments
from guardrail_models import AlignmentSelection, DrawingExportConfiguration
from guardrail_parsing import parse_number


MAX_LANDXML_BYTES = 10 * 1024 * 1024


def _load_source(content):
    if not isinstance(content, str) or not content.strip():
        raise ValueError("Provide the LandXML source text.")
    encoded = content.encode("utf-8")
    if len(encoded) > MAX_LANDXML_BYTES:
        raise ValueError("Choose a LandXML file of at most 10 MiB.")
    if "<!DOCTYPE" in content:
        raise ValueError("LandXML document type declarations are unsupported.")
    rejected = []
    try:
        alignments = load_alignments(StringIO(content), rejected_alignments=rejected)
    except ParseError as exc:
        raise ValueError(f"Invalid LandXML: {exc}") from None
    return sha256(encoded).hexdigest(), alignments, rejected


def inspect_landxml(content):
    source_hash, alignments, rejected = _load_source(content)
    return {
        "sha256": source_hash,
        "alignments": [
            {"index": index, "name": alignment.name, "linear_unit": alignment.linear_unit,
             "station_regions": alignment.civil_region_labels()}
            for index, alignment in enumerate(alignments)
        ],
        "rejected_alignments": rejected,
    }


def _text(settings, field, default=None):
    value = settings.get(field, default)
    if not isinstance(value, str) or not value.strip() or len(value) > 100:
        raise ValueError(f"Enter valid text for {field}.")
    return value


def export_dxf(snapshot, settings):
    mode = PlacementMode(settings.get("mode", "standalone"))
    layout = DividedLayout(settings.get("divided_layout", "outside"))
    units = 2
    if mode == PlacementMode.STANDALONE:
        placement = standalone_placement(snapshot, parse_number(_text(settings, "bridge_length", "100")))
    else:
        source_hash, alignments, _ = _load_source(settings.get("content"))
        if settings.get("sha256") != source_hash:
            raise ValueError("LandXML changed. Inspect the source and select the alignment again.")
        index = settings.get("alignment_index")
        if type(index) is not int or not 0 <= index < len(alignments):
            raise ValueError("Select a valid Guardrail LandXML alignment.")
        alignment = alignments[index]
        start = alignment.civil_to_internal(_text(settings, "bridge_start"))
        end = alignment.civil_to_internal(_text(settings, "bridge_end"))
        if end <= start:
            raise ValueError("Bridge end station must be greater than bridge start station.")
        units = 21 if "".join(alignment.linear_unit.split()) == "ussurveyfoot" else 2
        placement = AlignmentSelection(mode, alignment, start, end, linear_unit=alignment.linear_unit)

    model = drawing_inputs(snapshot, DrawingExportConfiguration(placement, layout, units))
    with TemporaryDirectory() as folder:
        path = Path(folder) / "guardrail-plan.dxf"
        export_guardrail_dxf(path, model)
        return {"filename": path.name, "mime": "application/dxf", "content": path.read_bytes()}
