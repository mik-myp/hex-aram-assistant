// Windows SDK only; no C++/CX, NuGet, Electron ABI, or third-party runtime.
// Official API references (checked 2026-12-07):
// https://learn.microsoft.com/windows/apps/develop/cpp-winrt/get-started
// https://learn.microsoft.com/windows/apps/develop/cpp-winrt/concurrency
// https://learn.microsoft.com/uwp/api/windows.security.cryptography.cryptographicbuffer.createfrombytearray
// https://learn.microsoft.com/uwp/api/windows.graphics.imaging.softwarebitmap.createcopyfrombuffer
// https://learn.microsoft.com/windows/win32/api/stringapiset/nf-stringapiset-widechartomultibyte
// Microsoft documents package identity as a desktop OCR support requirement:
// https://learn.microsoft.com/uwp/api/windows.media.ocr
// Standalone NSIS/portable deployment still requires real Windows validation.
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Globalization.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Media.Ocr.h>
#include <winrt/Windows.Security.Cryptography.h>
#include <winrt/Windows.Storage.Streams.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <new>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace {
using winrt::Windows::Globalization::Language;
using winrt::Windows::Graphics::Imaging::BitmapAlphaMode;
using winrt::Windows::Graphics::Imaging::BitmapPixelFormat;
using winrt::Windows::Graphics::Imaging::SoftwareBitmap;
using winrt::Windows::Media::Ocr::OcrEngine;
using winrt::Windows::Media::Ocr::OcrResult;
using winrt::Windows::Security::Cryptography::CryptographicBuffer;
using winrt::Windows::Storage::Streams::IBuffer;

constexpr std::uint32_t hbo1Magic = 0x314F4248;
constexpr std::uint32_t quitMagic = 0x54495551;
constexpr std::uint32_t maxDimension = 4096;
constexpr std::uint64_t maxFrameBytes = 32ULL * 1024 * 1024;

struct Apartment {
    Apartment() { winrt::init_apartment(winrt::apartment_type::multi_threaded); }
    ~Apartment() { winrt::uninit_apartment(); }
    Apartment(Apartment const&) = delete;
    Apartment& operator=(Apartment const&) = delete;
};

bool writeLine(std::string_view line) {
    const bool written = std::fwrite(line.data(), 1, line.size(), stdout) == line.size()
        && std::fputc('\n', stdout) != EOF;
    const bool flushed = std::fflush(stdout) == 0;
    return written && flushed;
}

std::string utf8(winrt::hstring const& text) {
    if (text.empty()) return {};
    if (text.size() > static_cast<std::uint32_t>((std::numeric_limits<int>::max)())) {
        throw winrt::hresult_invalid_argument();
    }
    const int length = static_cast<int>(text.size());
    const int required = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS,
        text.c_str(), length, nullptr, 0, nullptr, nullptr);
    if (required == 0) winrt::throw_last_error();
    std::string result(static_cast<std::size_t>(required), '\0');
    if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.c_str(), length,
        result.data(), required, nullptr, nullptr) == 0) winrt::throw_last_error();
    return result;
}

void appendJsonString(std::string& output, winrt::hstring const& text) {
    constexpr char hex[] = "0123456789abcdef";
    output += '"';
    for (unsigned char character : utf8(text)) {
        if (character == '"' || character == '\\') {
            output += '\\';
            output += static_cast<char>(character);
        } else if (character < 0x20) {
            output += "\\u00";
            output += hex[character >> 4];
            output += hex[character & 0x0f];
        } else {
            output += static_cast<char>(character);
        }
    }
    output += '"';
}

int coordinate(double value, std::uint32_t limit) {
    if (!std::isfinite(value)) throw winrt::hresult_invalid_argument();
    return static_cast<int>(std::clamp(value, 0.0, static_cast<double>(limit)));
}

std::string serialize(OcrResult const& result, std::uint32_t width, std::uint32_t height) {
    std::string output = "{\"ok\":true,\"text\":";
    appendJsonString(output, result.Text());
    output += ",\"words\":[";
    bool first = true;
    for (auto const& line : result.Lines()) {
        for (auto const& word : line.Words()) {
            if (!first) output += ',';
            first = false;
            const auto rect = word.BoundingRect();
            output += "{\"t\":";
            appendJsonString(output, word.Text());
            output += ",\"x0\":" + std::to_string(coordinate(rect.X, width));
            output += ",\"x1\":" + std::to_string(coordinate(static_cast<double>(rect.X) + rect.Width, width));
            output += ",\"y0\":" + std::to_string(coordinate(rect.Y, height));
            output += ",\"y1\":" + std::to_string(coordinate(static_cast<double>(rect.Y) + rect.Height, height));
            output += '}';
        }
    }
    output += "]}";
    return output;
}

bool isChinese(Language const& language) {
    const auto tag = language.LanguageTag();
    return tag.size() >= 2 && (tag[0] == L'z' || tag[0] == L'Z')
        && (tag[1] == L'h' || tag[1] == L'H');
}

OcrEngine chineseEngine() {
    constexpr std::array<wchar_t const*, 4> preferred{
        L"zh-Hans-CN", L"zh-Hans", L"zh-Hant-TW", L"zh-Hant-HK"};
    for (auto const* tag : preferred) {
        if (auto engine = OcrEngine::TryCreateFromLanguage(Language{tag})) return engine;
    }
    for (auto const& language : OcrEngine::AvailableRecognizerLanguages()) {
        if (isChinese(language)) {
            if (auto engine = OcrEngine::TryCreateFromLanguage(language)) return engine;
        }
    }
    auto profile = OcrEngine::TryCreateFromUserProfileLanguages();
    if (profile && isChinese(profile.RecognizerLanguage())) return profile;
    return nullptr;
}

enum class ReadStatus { complete, eof, truncated, ioError };

ReadStatus readExact(std::uint8_t* destination, std::size_t length) {
    std::size_t offset = 0;
    while (offset < length) {
        const auto count = std::fread(destination + offset, 1, length - offset, stdin);
        offset += count;
        if (count == 0) {
            if (std::ferror(stdin)) return ReadStatus::ioError;
            return offset == 0 ? ReadStatus::eof : ReadStatus::truncated;
        }
    }
    return ReadStatus::complete;
}

std::uint32_t littleEndian(std::uint8_t const* bytes) {
    return static_cast<std::uint32_t>(bytes[0])
        | (static_cast<std::uint32_t>(bytes[1]) << 8)
        | (static_cast<std::uint32_t>(bytes[2]) << 16)
        | (static_cast<std::uint32_t>(bytes[3]) << 24);
}

std::string errorLine(char const* stage, winrt::hresult_error const& error) {
    return std::string("ERROR:") + stage + ':' + std::to_string(error.code().value);
}

struct FrameReply {
    std::string line;
    bool fatal = false;
};

FrameReply recognizeFrame(OcrEngine const& engine, std::uint32_t width,
    std::uint32_t height, std::size_t byteLength) {
    IBuffer buffer{nullptr};
    SoftwareBitmap bitmap{nullptr};
    char const* stage = "body";
    FrameReply reply;
    bool bodyConsumed = false;
    try {
        {
            std::vector<std::uint8_t> pixels(byteLength);
            const auto read = readExact(pixels.data(), pixels.size());
            if (read != ReadStatus::complete) {
                return {read == ReadStatus::ioError ? "ERROR:body:io" : "ERROR:body:truncated", true};
            }
            bodyConsumed = true;
            stage = "bitmap";
            buffer = CryptographicBuffer::CreateFromByteArray(winrt::array_view<std::uint8_t const>{pixels});
            bitmap = SoftwareBitmap::CreateCopyFromBuffer(buffer, BitmapPixelFormat::Bgra8,
                static_cast<int>(width), static_cast<int>(height), BitmapAlphaMode::Premultiplied);
            buffer = nullptr; // CreateCopyFromBuffer deep-copies; release both input copies now.
        }
        stage = "recognize";
        const auto result = engine.RecognizeAsync(bitmap).get();
        stage = "json";
        reply.line = serialize(result, width, height);
    } catch (winrt::hresult_error const& error) {
        reply = {errorLine(stage, error), !bodyConsumed};
    } catch (std::bad_alloc const&) {
        reply = {std::string("ERROR:") + stage + ":memory", true};
    } catch (...) {
        reply = {std::string("ERROR:") + stage + ":exception", true};
    }
    try {
        if (bitmap) bitmap.Close();
    } catch (winrt::hresult_error const& error) {
        reply.line = errorLine("cleanup", error);
    } catch (...) {
        reply = {"ERROR:cleanup:exception", true};
    }
    bitmap = nullptr;
    buffer = nullptr;
    // All frame-local WinRT references and pixel storage die before stdout acknowledges it.
    return reply;
}

int serve(bool selfTest) {
    const auto engine = chineseEngine();
    if (!engine) return writeLine("UNSUPPORTED") ? 0 : 1;
    if (!writeLine("READY:" + utf8(engine.RecognizerLanguage().LanguageTag()))) return 1;
    if (selfTest) return 0;
    for (;;) {
        std::array<std::uint8_t, 12> header{};
        const auto read = readExact(header.data(), header.size());
        if (read == ReadStatus::eof) return 0;
        if (read != ReadStatus::complete) {
            writeLine(read == ReadStatus::ioError ? "ERROR:header:io" : "ERROR:header:truncated");
            return 1;
        }
        const auto magic = littleEndian(header.data());
        const auto width = littleEndian(header.data() + 4);
        const auto height = littleEndian(header.data() + 8);
        if (magic == quitMagic) {
            if (width == 0 && height == 0) return 0;
            writeLine("ERROR:bounds:quit");
            return 1;
        }
        if (magic != hbo1Magic) {
            writeLine("ERROR:header:magic");
            return 1;
        }
        if (width == 0 || height == 0 || width > maxDimension || height > maxDimension) {
            writeLine("ERROR:bounds:dimensions");
            return 1;
        }
        // Widen before multiplication, and validate before allocating or reading the body.
        const std::uint64_t byteLength = static_cast<std::uint64_t>(width) * height * 4;
        if (byteLength > maxFrameBytes) {
            writeLine("ERROR:bounds:bytes");
            return 1;
        }
        const auto reply = recognizeFrame(engine, width, height, static_cast<std::size_t>(byteLength));
        if (!writeLine(reply.line) || reply.fatal) return 1;
    }
}
} // namespace

int main(int argc, char* argv[]) {
    const bool selfTest = argc == 2 && std::string_view(argv[1]) == "--self-test";
    const int outputDescriptor = _fileno(stdout);
    if (outputDescriptor < 0 || _setmode(outputDescriptor, _O_BINARY) == -1) return 1;
    // Switch stdin before any input or WinRT initialization. A self-test may
    // have no stdin handle; never pass that invalid descriptor to the CRT.
    const int inputDescriptor = _fileno(stdin);
    const bool binaryInput = inputDescriptor >= 0 && _setmode(inputDescriptor, _O_BINARY) != -1;
    if (argc != 1 && !selfTest) {
        writeLine("ERROR:args");
        return 1;
    }
    if (!binaryInput && !selfTest) {
        writeLine("ERROR:stdin:binary");
        return 1;
    }
    try {
        const Apartment apartment;
        return serve(selfTest); // Engine destruction precedes apartment teardown on every exit.
    } catch (...) {
        writeLine("ERROR:init");
        return 1;
    }
}
