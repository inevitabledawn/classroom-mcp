import Foundation
import PDFKit
import AppKit

// Text is an observation; page images preserve formulas and image-only material.
do {
    guard [3, 5].contains(CommandLine.arguments.count) else { throw NSError(domain: "invalid_arguments", code: 1) }
    let unitLimit = CommandLine.arguments.count == 5 ? Int(CommandLine.arguments[3]) ?? 0 : 100
    let pixelLimit = CommandLine.arguments.count == 5 ? Int(CommandLine.arguments[4]) ?? 0 : 196_000_000
    let input = URL(fileURLWithPath: CommandLine.arguments[1])
    let output = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
    guard let document = PDFDocument(url: input), !document.isLocked else { throw NSError(domain: "pdf_unreadable", code: 1) }
    guard document.pageCount > 0 else { throw NSError(domain: "pdf_empty", code: 1) }
    var units: [[String: Any]] = []
    let count = min(document.pageCount, 100, unitLimit, pixelLimit / 1_960_000)
    guard count > 0 else { throw NSError(domain: "preparation_budget_exhausted", code: 1) }
    var warnings = ["visual_review_required"]
    if count < document.pageCount { warnings.append("page_limit_\(count)") }
    for number in 0..<count {
      try autoreleasepool {
        guard let page = document.page(at: number) else { throw NSError(domain: "page_unreadable", code: 1) }
        let bounds = page.bounds(for: .mediaBox)
        guard bounds.width.isFinite, bounds.height.isFinite, bounds.width > 0, bounds.height > 0, bounds.width <= 1_000_000, bounds.height <= 1_000_000 else { throw NSError(domain: "page_size_limit", code: 1) }
        let image = page.thumbnail(of: NSSize(width: 1400, height: 1400), for: .mediaBox)
        guard let tiff = image.tiffRepresentation,
              let bitmap = NSBitmapImageRep(data: tiff),
              let png = bitmap.representation(using: .png, properties: [:]) else { throw NSError(domain: "page_render_failed", code: 1) }
        let name = "page-\(number + 1).png"
        try png.write(to: output.appendingPathComponent(name), options: .atomic)
        let text = page.string ?? ""
        units.append(["label": "Page \(number + 1)", "text": text, "images": [name], "notes": ""])
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { warnings.append("image_only_page_\(number + 1)") }
        if units.reduce(0, { $0 + (($1["text"] as? String)?.count ?? 0) }) > 2_000_000 { throw NSError(domain: "text_limit", code: 1) }
      }
    }
    let result: [String: Any] = ["units": units, "warnings": warnings, "complete": count == document.pageCount]
    let data = try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])
    try data.write(to: output.appendingPathComponent("extraction.json"), options: .atomic)
} catch {
    fputs("pdf_extraction_failed\n", stderr)
    exit(1)
}
