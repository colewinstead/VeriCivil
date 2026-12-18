"""ReportLab layout only; no widget reads or engineering calculations."""

from xml.sax.saxutils import escape
from guardrail_design import INCR_GUARDRAIL_FT
from guardrail_models import ReportModel
from guardrail_report import report_payload, validate_pdf_numbers

FINAL_OUTPUT_LABELS = ("A - Near Side", "B - Near Rail", "C - Opposing Side", "D - Opposing Rail")


def generate_pdf_calc_sheet(pdf_path: str, data: dict) -> None:
    """Create a formal, four-decimal-place engineering calculation package."""
    validate_pdf_numbers(data)
    try:
        from reportlab.lib import colors
        from reportlab.lib.enums import TA_CENTER, TA_LEFT
        from reportlab.lib.pagesizes import letter
        from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
        from reportlab.lib.units import inch
        from reportlab.platypus import (
            KeepTogether,
            PageBreak,
            Paragraph,
            SimpleDocTemplate,
            Spacer,
            Table,
            TableStyle,
        )
    except ImportError as e:
        raise RuntimeError(
            "ReportLab is not available. Install it with:\n"
            "  python -m pip install reportlab\n"
            f"Original error: {e}"
        )

    navy = colors.HexColor("#17365D")
    blue = colors.HexColor("#D9E7F5")
    light_blue = colors.HexColor("#EDF3F8")
    light_gray = colors.HexColor("#F2F3F5")
    medium_gray = colors.HexColor("#B7BEC7")
    dark_gray = colors.HexColor("#3D4650")

    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(
        name="DocumentTitle",
        parent=styles["Title"],
        fontName="Helvetica-Bold",
        fontSize=17,
        leading=20,
        textColor=navy,
        alignment=TA_LEFT,
        spaceAfter=3,
    ))
    styles.add(ParagraphStyle(
        name="DocumentSubtitle",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9,
        leading=12,
        textColor=dark_gray,
        spaceAfter=10,
    ))
    styles.add(ParagraphStyle(
        name="SectionHeading",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=10,
        leading=12,
        textColor=colors.white,
        backColor=navy,
        borderPadding=(5, 7, 5, 7),
        spaceBefore=8,
        spaceAfter=5,
    ))
    styles.add(ParagraphStyle(
        name="Subheading",
        parent=styles["Heading3"],
        fontName="Helvetica-Bold",
        fontSize=10,
        leading=12,
        textColor=navy,
        spaceBefore=5,
        spaceAfter=4,
    ))
    styles.add(ParagraphStyle(
        name="BodySmall",
        parent=styles["BodyText"],
        fontName="Helvetica",
        fontSize=8.5,
        leading=11,
    ))
    styles.add(ParagraphStyle(
        name="ProjectMetadata",
        parent=styles["BodySmall"],
        fontName="Helvetica-Bold",
        fontSize=10,
        leading=13,
    ))
    styles.add(ParagraphStyle(
        name="Equation",
        parent=styles["BodyText"],
        fontName="Times-Roman",
        fontSize=11,
        leading=14,
        textColor=dark_gray,
    ))
    styles.add(ParagraphStyle(
        name="ResultValue",
        parent=styles["BodyText"],
        fontName="Helvetica-Bold",
        fontSize=13,
        leading=15,
        alignment=TA_CENTER,
        textColor=navy,
    ))
    styles.add(ParagraphStyle(
        name="ResultLabel",
        parent=styles["BodyText"],
        fontName="Helvetica-Bold",
        fontSize=8,
        leading=10,
        alignment=TA_CENTER,
        textColor=dark_gray,
    ))
    styles.add(ParagraphStyle(
        name="Note",
        parent=styles["BodyText"],
        fontName="Helvetica-Oblique",
        fontSize=7.5,
        leading=10,
        textColor=dark_gray,
    ))
    styles.add(ParagraphStyle(
        name="AppendixTitle",
        parent=styles["Title"],
        fontName="Helvetica-Bold",
        fontSize=20,
        leading=24,
        alignment=TA_CENTER,
        textColor=navy,
    ))

    generated = str(data.get("__generated_time", "")).strip()
    version = str(data.get("__app_version", "")).strip()
    doc = SimpleDocTemplate(
        pdf_path,
        pagesize=letter,
        rightMargin=0.55 * inch,
        leftMargin=0.55 * inch,
        topMargin=0.55 * inch,
        bottomMargin=0.52 * inch,
        title=f"{data.get('Project', '')} Guardrail Calculations",
        author="",
        subject="Guardrail length-of-need calculations",
    )

    def footer(canvas, document):
        canvas.saveState()
        page_width, _ = letter
        canvas.setStrokeColor(medium_gray)
        canvas.setLineWidth(0.5)
        canvas.line(doc.leftMargin, 0.38 * inch, page_width - doc.rightMargin, 0.38 * inch)
        canvas.setFont("Helvetica", 7)
        canvas.setFillColor(dark_gray)
        canvas.drawString(doc.leftMargin, 0.23 * inch, f"Guardrail Calculation Package {version}".strip())
        canvas.drawCentredString(page_width / 2, 0.23 * inch, f"Generated {generated}")
        canvas.drawRightString(page_width - doc.rightMargin, 0.23 * inch, f"Page {document.page}")
        canvas.restoreState()

    def p(text, style="BodySmall"):
        return Paragraph(str(text), styles[style])

    def value(key, default=""):
        raw = data.get(key, default)
        return "" if raw is None else escape(str(raw))

    def section(title):
        return Paragraph(title, styles["SectionHeading"])

    def metadata_table():
        emphasized = data.get("__emphasize_project_metadata", False)

        def meta(text):
            return p(text, "ProjectMetadata" if emphasized else "BodySmall")

        rows = [
            [meta("<b>Project</b>"), meta(value("Project")), meta(f"<b>{value('Project Number Label', 'Job Number')}</b>"), meta(value("Job Number"))],
            [meta("<b>Route / Location</b>"), meta(value("Route / Location")), meta("<b>Calculation Date</b>"), meta(value("Calculation Date"))],
            [meta("<b>Prepared By</b>"), meta(value("Prepared By")), meta("<b>Checked By</b>"), meta(value("Checked By"))],
        ]
        if data.get("County"):
            rows.append([meta("<b>County</b>"), meta(value("County")), "", ""])
        widths = (1.02, 2.36, 1.22, 1.78) if emphasized else (0.95, 2.35, 1.08, 2.0)
        table = Table(rows, colWidths=[width * inch for width in widths])
        table.setStyle(TableStyle([
            ("GRID", (0, 0), (-1, -1), 0.5, medium_gray),
            ("BACKGROUND", (0, 0), (0, -1), light_gray),
            ("BACKGROUND", (2, 0), (2, -1), light_gray),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("LEFTPADDING", (0, 0), (-1, -1), 5),
            ("RIGHTPADDING", (0, 0), (-1, -1), 5),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ]))
        return table

    def key_value_table(items, columns=2):
        rows = []
        if columns == 2:
            for i in range(0, len(items), 2):
                pair = items[i:i + 2]
                row = []
                for label, val in pair:
                    row.extend([p(f"<b>{label}</b>"), p(val)])
                if len(pair) == 1:
                    row.extend([p(""), p("")])
                rows.append(row)
            widths = [1.48 * inch, 1.72 * inch, 1.48 * inch, 1.72 * inch]
        else:
            rows = [[p(f"<b>{label}</b>"), p(val)] for label, val in items]
            widths = [2.4 * inch, 4.0 * inch]
        table = Table(rows, colWidths=widths)
        table.setStyle(TableStyle([
            ("GRID", (0, 0), (-1, -1), 0.4, medium_gray),
            ("BACKGROUND", (0, 0), (0, -1), light_gray),
            ("BACKGROUND", (2, 0), (2, -1), light_gray),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("LEFTPADDING", (0, 0), (-1, -1), 5),
            ("RIGHTPADDING", (0, 0), (-1, -1), 5),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        return table

    def output_boxes():
        cells = [
            [p(label, "ResultLabel") for label in FINAL_OUTPUT_LABELS],
            [p(f"{value(key)} ft", "ResultValue") for key in (
                "A (near) (ft)", "B (near) (ft)", "C (opp) (ft)", "D (opp) (ft)",
            )],
        ]
        table = Table(cells, colWidths=[1.6 * inch] * 4, rowHeights=[0.27 * inch, 0.43 * inch])
        table.setStyle(TableStyle([
            ("SPAN", (0, 0), (0, 0)),
            ("BACKGROUND", (0, 0), (-1, 0), blue),
            ("BACKGROUND", (0, 1), (-1, 1), colors.white),
            ("BOX", (0, 0), (-1, -1), 0.8, navy),
            ("INNERGRID", (0, 0), (-1, -1), 0.5, navy),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        return table

    def calculation_block(side_name, x_eq_key, x_min_key, output_rows):
        from guardrail_pdf_math import MathEquation

        near = x_eq_key == "__x_eq_near"
        body = [section("NEAR SIDE - OUTPUTS A AND B" if near else "OPPOSING SIDE - OUTPUTS C AND D"),
                p(side_name, "Subheading")]
        inputs = data.get("__math_inputs")
        if not inputs:
            body.append(p(value(x_eq_key), "Equation"))
            body.extend(p(equation, "Equation") for _, equation, _ in output_rows)
            return KeepTogether(body)
        la, lr, l1, q = (inputs[key] for key in ("LA", "LR", "L1", "q"))
        l2 = inputs["L2_near" if near else "L2_opp"]
        if inputs["flared"]:
            symbolic = r"\dfrac{L_A + q L_1 - L_2}{q + \frac{L_A}{L_R}}"
            substitution = rf"\dfrac{{{la} + {q} \times {l1} - {l2}}}{{{q} + \frac{{{la}}}{{{lr}}}}}"
        else:
            symbolic = r"\dfrac{L_R(L_A - L_2)}{L_A}"
            substitution = rf"\dfrac{{{lr}({la} - {l2})}}{{{la}}}"
        required, rail, overall = ("B", "B", "A") if near else ("D", "D", "C")
        terminal = data["Terminal section (ft)"]
        required_value, rail_value, overall_value = (row[2] for row in output_rows)
        increment = f"{INCR_GUARDRAIL_FT:.4f}"
        body.extend([
            MathEquation(r"X_{\min}", symbolic),
            MathEquation("", substitution, r"\approx"),
            MathEquation("", rf"\mathbf{{{data[x_min_key]}}}\;\mathrm{{ft}}", r"\approx"),
            Spacer(1, 8),
            p("Required rail length", "Subheading"),
            MathEquation(rf"{required}_{{\mathrm{{req}}}}", r"X_{\min} - L_1 - T"),
            MathEquation("", rf"{data[x_min_key]} - {l1} - {terminal}"),
            MathEquation("", rf"\mathbf{{{required_value}}}\;\mathrm{{ft}}", r"\approx"),
            Spacer(1, 8),
            p("Round up to the next 12.5-ft increment", "Subheading"),
            MathEquation(rail, rf"{increment}\left\lceil\frac{{\max({increment},\;{required}_{{\mathrm{{req}}}})}}{{{increment}}}\right\rceil"),
            MathEquation("", rf"{increment}\left\lceil\frac{{\max({increment},\;{required_value})}}{{{increment}}}\right\rceil"),
            MathEquation("", rf"\mathbf{{{rail_value}}}\;\mathrm{{ft}}"),
            Spacer(1, 8),
            p("Overall installed length", "Subheading"),
            MathEquation(overall, rf"{rail} + L_1 + T"),
            MathEquation("", rf"{rail_value} + {l1} + {terminal}"),
            MathEquation("", rf"\mathbf{{{overall_value}}}\;\mathrm{{ft}}", r"\approx"),
        ])
        return KeepTogether(body)

    def clear_zone_note():
        return p(value("Clear-Zone Note"), "Note") if data.get("Clear-Zone Note") else Spacer(1, 0)

    story = [
        Paragraph("GUARDRAIL LENGTH-OF-NEED CALCULATIONS", styles["DocumentTitle"]),
        Paragraph(
            "Bridge approach guardrail based on MDOT Roadway Design Manual Table 9-6-A and GR-4 dimensions.",
            styles["DocumentSubtitle"],
        ),
        metadata_table(),
        section("DESIGN INPUTS"),
        key_value_table([
            ("Facility", value("Facility")),
            ("Design Speed", f"{value('Design speed (mph)')} mph"),
            ("Design ADT", value("Design ADT")),
            *[(key, value(key)) for key in (
                "Clear-Zone Criteria", "Clear-Zone Slope", "Clear-Zone Selection",
            ) if key in data],
            ("Runout Length, LR", f"{value('LR (ft)')} ft"),
            ("Hazard Offset, LA", f"{value('LA (ft)')} ft"),
            ("Near-Side Offset, L2", f"{value('Near-side L2 (ft)')} ft"),
            ("Opposing-Side Offset, L2", f"{value('Opp-side L2 (ft)')} ft"),
            ("Lane Width", f"{value('Lane width (ft)')} ft"),
            ("Transition Length, L1", f"{value('L1 (ft)')}"),
            ("Terminal Section", f"{value('Terminal section (ft)')} ft"),
            ("Flare Rate, a/b", value("Flare rate a/b")),
            ("Guardrail Increment", f"{INCR_GUARDRAIL_FT:.4f} ft"),
        ]),
        Spacer(1, 4),
        clear_zone_note(),
        section("FINAL DESIGN OUTPUTS"),
        output_boxes(),
        Spacer(1, 5),
        key_value_table([
            ("Near Side Including Gating", f"{value('Near + gating (ft)')} ft"),
            ("Opposing Side Including Gating", f"{value('Opp + gating (ft)')} ft"),
        ]),
        section("SUPPORTING RESULTS"),
        key_value_table([
            ("Near Minimum X", f"{value('X(min) near (ft)')} ft"),
            ("Near Required Rail, B", f"{value('B required (ft)')} ft"),
            ("Opposing Minimum X", f"{value('X(min) opp (ft)')} ft"),
            ("Opposing Required Rail, D", f"{value('D required (ft)')} ft"),
            ("Rounded Rail, B", f"{value('B (near) (ft)')} ft"),
            ("Rounded Rail, D", f"{value('D (opp) (ft)')} ft"),
        ]),
        Spacer(1, 7),
        p(
            "<b>Design basis:</b> MDOT Roadway Design Manual, Table 9-6-A, Barrier Length of Need. "
            "Calculated guardrail lengths are rounded in accordance with the existing 12.5000-foot increment workflow.",
            "Note",
        ),
        Spacer(1, 4),
        p(
            "<b>Engineering disclaimer:</b> This calculation package documents user-entered inputs and computed results. "
            "It is not a sealed or stamped engineering document and must be independently reviewed for project applicability.",
            "Note",
        ),
    ]

    style = int(data.get("__pdf_style", 3))
    if style in (2, 3):
        if style == 3:
            story.append(PageBreak())
        story.extend([
            Paragraph("DETAILED CALCULATIONS", styles["DocumentTitle"]),
            Paragraph(
                f"Project: {value('Project')} &nbsp;&nbsp; | &nbsp;&nbsp; {value('Project Number Label', 'Job Number')}: {value('Job Number')}"
                + (f" &nbsp;&nbsp; | &nbsp;&nbsp; County: {value('County')}" if data.get("County") else ""),
                styles["DocumentSubtitle"],
            ),
            section("COMMON PARAMETERS"),
            key_value_table([
                ("Design Speed", f"{value('Design speed (mph)')} mph"),
                ("Design ADT", value("Design ADT")),
                *[(key, value(key)) for key in (
                    "Clear-Zone Criteria", "Clear-Zone Slope", "Clear-Zone Selection",
                ) if key in data],
                ("LA", f"{value('LA (ft)')} ft"),
                ("L1", f"{value('L1 (ft)')}"),
                ("Terminal Section", f"{value('Terminal section (ft)')} ft"),
                ("LR", f"{value('LR (ft)')} ft"),
                ("Flare ratio, q = b/a", escape(str(data.get("__math_inputs", {}).get("q", "b/a")))),
            ]),
            Spacer(1, 4),
            clear_zone_note(),
            p("<i>T</i> = terminal section length. Lengths in feet.", "Note"),
            calculation_block(
                "Near-Side Length of Need",
                "__x_eq_near",
                "X(min) near (ft)",
                [
                    ("B Required", value("__b_required_eq"), value("B required (ft)")),
                    ("Output B", value("__b_round_eq"), value("B (near) (ft)")),
                    ("Output A", value("__a_eq_near"), value("A (near) (ft)")),
                ],
            ),
            Spacer(1, 8),
            calculation_block(
                "Opposing-Side Length of Need",
                "__x_eq_opp",
                "X(min) opp (ft)",
                [
                    ("D Required", value("__d_required_eq"), value("D required (ft)")),
                    ("Output D", value("__d_round_eq"), value("D (opp) (ft)")),
                    ("Output C", value("__c_eq_opp"), value("C (opp) (ft)")),
                ],
            ),
            Spacer(1, 8),
            p(
                "All displayed calculated lengths are shown to four decimal places. Internal calculation precision and "
                "the established 12.5000-foot increment rounding method are unchanged. "
                "Substitutions show rounded values; results use full precision.",
                "Note",
            ),
        ])

    if style == 2:
        story = story[story.index(next(item for item in story if isinstance(item, Paragraph) and item.getPlainText() == "DETAILED CALCULATIONS")):]

    if data.get("__include_appendix"):
        story.extend([
            PageBreak(),
            Spacer(1, 2.2 * inch),
            Paragraph("APPENDIX A", styles["AppendixTitle"]),
            Spacer(1, 0.15 * inch),
            Paragraph("MDOT ROADWAY DESIGN MANUAL REFERENCE", styles["AppendixTitle"]),
            Spacer(1, 0.35 * inch),
            Paragraph(
                "The following reference pages are reproduced from the MDOT Roadway Design Manual and are included "
                "for calculation traceability.",
                ParagraphStyle(
                    "AppendixBody",
                    parent=styles["BodyText"],
                    fontName="Helvetica",
                    fontSize=10,
                    leading=14,
                    alignment=TA_CENTER,
                    textColor=dark_gray,
                ),
            ),
        ])

    doc.build(story, onFirstPage=footer, onLaterPages=footer)


def render_report(pdf_path, report: ReportModel) -> None:
    generate_pdf_calc_sheet(pdf_path, report_payload(report))

def generate_project_summary(output, project, project_number, county, installations):
    """Render the combined report's first section using the calculation sheet palette."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    navy = colors.HexColor("#17365D")
    blue = colors.HexColor("#EDF3F8")
    border = colors.HexColor("#B7BEC7")
    muted = colors.HexColor("#3D4650")
    title = ParagraphStyle("SummaryTitle", fontName="Helvetica-Bold", fontSize=17, leading=20, textColor=navy)
    subtitle = ParagraphStyle("SummarySubtitle", fontName="Helvetica-Bold", fontSize=12, leading=16, textColor=navy)
    body = ParagraphStyle("SummaryBody", fontSize=9, leading=12)
    small = ParagraphStyle("SummarySmall", parent=body, textColor=muted, fontSize=8.5)
    meta = ParagraphStyle("SummaryMetadata", parent=body, fontName="Helvetica-Bold", fontSize=10, leading=13)
    header = ParagraphStyle("SummaryTableHeader", parent=body, fontName="Helvetica-Bold", textColor=colors.white)
    numeric_header = ParagraphStyle("SummaryNumericHeader", parent=header, fontSize=8.5, alignment=2)
    number = ParagraphStyle("SummaryLength", parent=meta, fontSize=9, alignment=2, textColor=navy)
    doc = SimpleDocTemplate(output, pagesize=letter, leftMargin=40, rightMargin=40,
                            topMargin=40, bottomMargin=44, title="Guardrail Length of Need - Project Summary")

    def text(value, style=body):
        return Paragraph(escape(str(value)), style)

    info_rows = [[text("Project", meta), text(project or "(not provided)", meta),
                  text("Project Number", meta), text(project_number or "(not provided)", meta)]]
    if county:
        info_rows.append([text("County", meta), text(county, meta), "", ""])
    info = Table(info_rows, colWidths=[72, 194, 91, 175])
    info.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.5, border),
        ("BACKGROUND", (0, 0), (0, -1), blue), ("BACKGROUND", (2, 0), (2, 0), blue),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 7), ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        *([("SPAN", (1, 1), (-1, 1))] if county else []),
    ]))

    rows = [[text("Installation", header), text("Status", header),
             *(Paragraph("<br/>".join(escape(part) for part in label.rsplit(" ", 1)), numeric_header)
               for label in FINAL_OUTPUT_LABELS)]]
    for name, location, status, lengths in installations:
        identity = [Paragraph(f"<b>{escape(name)}</b>", body)]
        if location:
            identity.append(text(location, small))
        state = text("Valid") if lengths is not None else Paragraph(f"<b>Excluded</b><br/>{escape(status)}", small)
        measurements = [text(f"{value:,.4f}", number) for value in lengths] if lengths is not None else [text("-", number)] * len(FINAL_OUTPUT_LABELS)
        rows.append([identity, state, *measurements])
    schedule = Table(rows, colWidths=[148, 96, 72, 72, 72, 72], repeatRows=1, splitInRow=1)
    schedule.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), navy), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, blue]),
        ("LINEBELOW", (0, 1), (-1, -1), 0.5, border), ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 9), ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))

    def footer(canvas, document):
        canvas.saveState()
        canvas.setStrokeColor(border)
        canvas.line(40, 27, 572, 27)
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(muted)
        canvas.drawString(40, 16, "Guardrail Calculation Package | Project Summary")
        canvas.drawRightString(572, 16, f"Summary page {document.page}")
        canvas.restoreState()

    doc.build([
        text("GUARDRAIL LENGTH-OF-NEED CALCULATIONS", title), Spacer(1, 4),
        text("Project summary", subtitle), Spacer(1, 12), info, Spacer(1, 20),
        text("Final design outputs by installation", subtitle), Spacer(1, 5),
        text("Calculated lengths are in feet. Installed lengths and pay-item quantities are separate.", small),
        Spacer(1, 8), schedule,
    ], onFirstPage=footer, onLaterPages=footer)
