// Generate small original media fixtures for native playback checks.
import Foundation
import CoreGraphics
import ImageIO
import AVFoundation
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
let width = 320, height = 180
func draw(_ context: CGContext, _ frame: Int) {
    context.setFillColor(CGColor(red: 0.08, green: 0.24, blue: 0.33, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    context.setFillColor(CGColor(red: 0.3, green: 0.85, blue: 0.75, alpha: 1))
    context.fillEllipse(in: CGRect(x: 35 + frame * 5, y: 45, width: 90, height: 90))
}
let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width*4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
let gif = CGImageDestinationCreateWithURL(root.appendingPathComponent("sample.gif") as CFURL, "com.compuserve.gif" as CFString, 2, nil)!
CGImageDestinationSetProperties(gif, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
for frame in [0,24] {
    draw(context, frame)
    CGImageDestinationAddImage(gif, context.makeImage()!, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.5]] as CFDictionary)
}
assert(CGImageDestinationFinalize(gif))
let png = CGImageDestinationCreateWithURL(root.appendingPathComponent("sample.png") as CFURL, "public.png" as CFString, 1, nil)!
CGImageDestinationAddImage(png, context.makeImage()!, nil)
assert(CGImageDestinationFinalize(png))
let videoURL=root.appendingPathComponent("sample.mp4")
try? FileManager.default.removeItem(at: videoURL)
let writer = try AVAssetWriter(outputURL: videoURL, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB, kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height])
writer.add(input);writer.startWriting();writer.startSession(atSourceTime: .zero)
for frame in 0..<24 {
    while !input.isReadyForMoreMediaData { usleep(10000) }
    var pixel: CVPixelBuffer?
    CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pixel)
    let buffer=pixel!
    CVPixelBufferLockBaseAddress(buffer, [])
    let context=CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: width, height: height, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
    draw(context, frame)
    CVPixelBufferUnlockBaseAddress(buffer, [])
    assert(adaptor.append(buffer, withPresentationTime: CMTime(value: Int64(frame), timescale: 12)))
}
input.markAsFinished()
let finished=DispatchSemaphore(value: 0)
writer.finishWriting { finished.signal() }
finished.wait()
assert(writer.status == .completed, String(describing: writer.error))
print(root.path)
