import Foundation
import ImageIO

do {
    guard CommandLine.arguments.count == 5,
          let unitLimit = Int(CommandLine.arguments[3]),
          let pixelLimit = Int(CommandLine.arguments[4]), unitLimit > 0, pixelLimit > 0,
          let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary)
    else { throw NSError(domain: "image_unreadable", code: 1) }
    let output = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
    let count = CGImageSourceGetCount(source)
    guard count > 0 else { throw NSError(domain: "image_empty", code: 1) }
    var units: [[String: Any]] = []
    var pixels = 0
    for index in 0..<min(count, unitLimit, 100) {
      try autoreleasepool {
        guard let props = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any],
              let width = props[kCGImagePropertyPixelWidth] as? Int,
              let height = props[kCGImagePropertyPixelHeight] as? Int,
              width > 0, height > 0, width <= 20_000, height <= 20_000,
              width * height <= 20_000_000
        else { throw NSError(domain: "image_pixel_limit", code: 1) }
        if pixels + width * height > pixelLimit { return }
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: max(width, height)]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary)
        else { throw NSError(domain: "image_decode_failed", code: 1) }
        let name = "frame-\(index + 1).png"
        guard let destination = CGImageDestinationCreateWithURL(output.appendingPathComponent(name) as CFURL, "public.png" as CFString, 1, nil)
        else { throw NSError(domain: "image_output_failed", code: 1) }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { throw NSError(domain: "image_output_failed", code: 1) }
        pixels += image.width * image.height
        units.append(["label": "Image \(index + 1)", "text": "", "notes": "", "images": [name]])
      }
      if units.count != index + 1 { break }
    }
    guard !units.isEmpty else { throw NSError(domain: "image_pixel_limit", code: 1) }
    var warnings = ["image_only_visual_review_required"]
    if count > 1 { warnings.append("image_frames_are_not_animation_playback") }
    if units.count < count { warnings.append("image_frame_or_pixel_limit") }
    let result: [String: Any] = ["units": units, "warnings": warnings, "complete": units.count == count]
    try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]).write(to: output.appendingPathComponent("extraction.json"), options: .atomic)
} catch {
    fputs("image_extraction_failed\n", stderr)
    exit(1)
}
