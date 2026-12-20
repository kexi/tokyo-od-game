#include "Fetch.hpp"
#include <curl/curl.h>
#include <fstream>

namespace tokyo {
namespace {
size_t collect(char* data, size_t size, size_t count, void* context) {
    auto& bytes = *static_cast<Bytes*>(context);
    const auto n = size * count;
    if (n > 28 * 1024 * 1024 - bytes.size())
        return 0;
    try {
        bytes.insert(bytes.end(), data, data + n);
    } catch (...) {
        return 0;
    }
    return n;
}
int cancelled(void* c, curl_off_t, curl_off_t, curl_off_t, curl_off_t) {
    return static_cast<std::atomic<bool>*>(c)->load();
}
} // namespace
Fetch::Fetch(fs::path folder, bool replayOnly) : replayFolder(std::move(folder)), readOnly(replayOnly) {
    if (readOnly && !fs::is_directory(replayFolder))
        throw std::runtime_error("Missing tile directory");
    if (!readOnly && !replayFolder.empty())
        fs::create_directories(replayFolder);
    static const auto status = curl_global_init(CURL_GLOBAL_DEFAULT);
    if (status != CURLE_OK)
        throw std::runtime_error("curl global init");
}
fs::path Fetch::snapshot(const string& url) const {
    if (replayFolder.empty())
        return {};
    uint64_t hash = 14695981039346656037ULL;
    for (unsigned char ch : url)
        hash = (hash ^ ch) * 1099511628211ULL;
    return replayFolder / std::to_string(hash);
}
Bytes Fetch::get(const string& url) {
    if (stop)
        throw std::runtime_error("cancelled");
    // Only a QA run freezes a response. The desktop game keeps what it fetched in RAM.
    const auto frozen = snapshot(url);
    if (!frozen.empty()) {
        if (fs::exists(frozen))
            return readBytes(frozen);
        if (readOnly) {
            missing = true;
            throw std::runtime_error("Missing tile " + frozen.filename().string());
        }
    }
    using Curl = std::unique_ptr<CURL, decltype(&curl_easy_cleanup)>;
    Curl curl(curl_easy_init(), curl_easy_cleanup);
    if (!curl)
        throw std::runtime_error("curl init");
    Bytes bytes;
    auto handle = curl.get();
    curl_easy_setopt(handle, CURLOPT_URL, url.c_str());
    curl_easy_setopt(handle, CURLOPT_CONNECTTIMEOUT_MS, 3000L);
    curl_easy_setopt(handle, CURLOPT_TIMEOUT_MS, 11000L);
    curl_easy_setopt(handle, CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(handle, CURLOPT_ACCEPT_ENCODING, "");
    curl_easy_setopt(handle, CURLOPT_USERAGENT,
                     "TokyoOpenDrive/0.1 (macOS; https://github.com/kexi/tokyo-od-game)");
    curl_easy_setopt(handle, CURLOPT_WRITEFUNCTION, collect);
    curl_easy_setopt(handle, CURLOPT_WRITEDATA, &bytes);
    curl_easy_setopt(handle, CURLOPT_XFERINFOFUNCTION, cancelled);
    curl_easy_setopt(handle, CURLOPT_XFERINFODATA, &stop);
    curl_easy_setopt(handle, CURLOPT_NOPROGRESS, 0L);
    const auto code = curl_easy_perform(handle);
    long status = 0;
    curl_easy_getinfo(handle, CURLINFO_RESPONSE_CODE, &status);
    if (code != CURLE_OK)
        throw std::runtime_error(curl_easy_strerror(code));
    if (status == 404 || status == 403)
        bytes.clear();
    else if (status != 200)
        throw std::runtime_error("HTTP " + std::to_string(status));
    if (!frozen.empty()) {
        std::ofstream file(frozen, std::ios::binary);
        file.write(reinterpret_cast<const char*>(bytes.data()), std::streamsize(bytes.size()));
    }
    return bytes;
}
} // namespace tokyo
