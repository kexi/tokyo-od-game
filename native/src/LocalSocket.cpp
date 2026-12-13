#include "Apple.hpp"
#include "Automation.hpp"
#include <cerrno>
#include <fcntl.h>
#include <poll.h>
#include <sys/file.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

namespace tokyo {
namespace {
[[noreturn]] void systemFailure(const string& operation) {
    const int error = errno;
    throw std::runtime_error(operation + " (" + std::strerror(error) + ")");
}
struct Handle {
    int fd;
    explicit Handle(int descriptor) : fd(descriptor) {
        if (fd < 0)
            systemFailure("Open local session");
    }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
    ~Handle() { ::close(fd); }
};
struct Endpoint {
    string file;
    sockaddr_un address{};
    explicit Endpoint(const string& name) {
        constexpr auto chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_";
        if (name.empty() || name.size() > 40 || name.find_first_not_of(chars) != string::npos)
            throw std::invalid_argument("Session name must match [a-zA-Z0-9_-]{1,40}");
        const string dir = "/tmp/tokyo-open-drive-" + std::to_string(geteuid());
        if (::mkdir(dir.c_str(), 0700) < 0 && errno != EEXIST)
            systemFailure("Create local session directory");
        struct stat details{};
        const bool privateDir = ::lstat(dir.c_str(), &details) == 0 && S_ISDIR(details.st_mode) &&
                                details.st_uid == geteuid() && (details.st_mode & 077) == 0;
        if (!privateDir)
            throw std::runtime_error("Expected a private session directory");
        file = dir + "/" + name + ".sock";
        address.sun_family = AF_UNIX;
        if (file.size() >= sizeof(address.sun_path))
            throw std::length_error("Session path too long");
        std::memcpy(address.sun_path, file.c_str(), file.size() + 1);
        address.sun_len = sizeof(address);
    }
    const sockaddr* addr() const { return reinterpret_cast<const sockaddr*>(&address); }
};
struct Listener {
    Endpoint endpoint;
    Handle lock, socket;
    explicit Listener(const string& name)
        : endpoint(name),
          lock(::open((endpoint.file + ".lock").c_str(), O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0600)),
          socket(::socket(AF_UNIX, SOCK_STREAM, 0)) {
        if (::flock(lock.fd, LOCK_EX | LOCK_NB) < 0)
            throw std::runtime_error("Session is already running");
        // Only a process holding the session lock can reclaim a socket left by a crashed game.
        struct stat existing{};
        if (::lstat(endpoint.file.c_str(), &existing) == 0) {
            if (!S_ISSOCK(existing.st_mode) || existing.st_uid != geteuid())
                throw std::runtime_error("Unexpected session file");
            if (::unlink(endpoint.file.c_str()) < 0)
                systemFailure("Reclaim session socket");
        }
        if (::bind(socket.fd, endpoint.addr(), sizeof(endpoint.address)) < 0)
            systemFailure("Bind session");
        if (::chmod(endpoint.file.c_str(), 0600) < 0 || ::listen(socket.fd, 16) < 0)
            systemFailure("Listen on session");
    }
    ~Listener() { ::unlink(endpoint.file.c_str()); }
};
void setup(int fd, int seconds) {
    uid_t user = 0;
    gid_t group = 0;
    if (::getpeereid(fd, &user, &group) < 0 || user != geteuid())
        throw std::runtime_error("Unexpected session owner");
    const timeval timeout{seconds, 0};
    const int enabled = 1;
    if (::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout)) < 0 ||
        ::setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout)) < 0 ||
        ::setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &enabled, sizeof(enabled)) < 0)
        systemFailure("Configure socket");
}
void sendLine(int fd, string line) {
    line.push_back('\n');
    size_t sent = 0;
    while (sent < line.size()) {
        const ssize_t n = ::send(fd, line.data() + sent, line.size() - sent, 0);
        if (n < 0 && errno == EINTR)
            continue;
        if (n <= 0)
            systemFailure("Send session data");
        sent += size_t(n);
    }
}
string receiveLine(int fd, size_t limit) {
    char buf[8192];
    string line;
    while (line.size() <= limit) {
        const auto n = ::recv(fd, buf, sizeof(buf), 0);
        if (n < 0 && errno == EINTR)
            continue;
        if (n < 0)
            systemFailure("Read session data");
        if (!n)
            throw std::runtime_error("Connection closed before newline");
        const std::string_view part(buf, size_t(n));
        const auto end = part.find('\n');
        line.append(part.substr(0, end));
        if (end != string::npos)
            return line;
    }
    return line;
}
} // namespace
Json requestLocal(const string& name, const string& command) {
    Endpoint endpoint(name);
    Handle socket(::socket(AF_UNIX, SOCK_STREAM, 0));
    if (::connect(socket.fd, endpoint.addr(), sizeof(endpoint.address)) < 0)
        systemFailure("Connect to session " + name);
    setup(socket.fd, 180);
    sendLine(socket.fd, command);
    return Json::parse(receiveLine(socket.fd, 2 * 1024 * 1024));
}
int serveLocal(Automation& app, const string& name) {
    Listener listener(name);
    log("api_ready", {{"transport", listener.endpoint.file}, {"output", app.output().string()}});
    while (!app.stopped()) {
        const auto pool = autoreleasePool();
        app.display();
        if (app.stopped())
            break;
        pollfd waiting{listener.socket.fd, POLLIN, 0};
        const int ready = ::poll(&waiting, 1, app.visible() ? 20 : -1);
        if (ready == 0 || (ready < 0 && errno == EINTR))
            continue;
        if (ready < 0)
            systemFailure("Wait for command");
        Handle client(::accept(listener.socket.fd, nullptr, nullptr));
        try {
            setup(client.fd, 2);
            const auto response = app.process(receiveLine(client.fd, requestLimit));
            app.display();
            sendLine(client.fd, response.dump());
        } catch (const std::exception& e) {
            log("api_disconnected", {{"reason", e.what()}});
        }
    }
    return 0;
}
} // namespace tokyo
