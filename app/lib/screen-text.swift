import Foundation
import Vision

var recognized: [String: String] = [:]
for path in CommandLine.arguments.dropFirst() {
 let request = VNRecognizeTextRequest()
 request.recognitionLevel = .accurate
 request.recognitionLanguages = ["ru-RU", "en-US"]
 request.usesLanguageCorrection = true
 do {
  try VNImageRequestHandler(url: URL(fileURLWithPath: path), options: [:]).perform([request])
  recognized[path] = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ")
 } catch {
  recognized[path] = ""
 }
}
let data = try JSONSerialization.data(withJSONObject: recognized)
print(String(decoding: data, as: UTF8.self))
