// The APK ships authenticated gzip/tar assets. libarchive parses metadata and
// file contents, but never chooses a filesystem path or runs an external tool.
#include <archive.h>
#include <archive_entry.h>
#include <jni.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#include <cerrno>
#include <cstring>
#include <memory>
#include <stdexcept>
#include <string>
#include <utility>

namespace {
using std::string;
using std::runtime_error;
constexpr int directoryFlags = O_RDONLY | O_CLOEXEC | O_DIRECTORY | O_NOFOLLOW;

[[noreturn]] void ioError(const char *action) {
    const int code = errno;
    throw runtime_error(string(action) + ": " + strerror(code) + " (" + std::to_string(code) + ")");
}

class Fd {
    int value;
public:
    explicit Fd(int fd = -1) : value(fd) {}
    Fd(const Fd &) = delete;
    ~Fd() { if (value >= 0) close(value); }
    int get() const { return value; }
    void reset(int fd) {
        if (value >= 0) close(value);
        value = fd;
    }
    void finish() {
        if (close(std::exchange(value, -1)) < 0) ioError("close");
    }
};

int directoryAt(int parent, const char *name) {
    int fd = openat(parent, name, directoryFlags);
    if (fd < 0 && errno == ENOENT) {
        if (mkdirat(parent, name, 0755) < 0) ioError("mkdir");
        fd = openat(parent, name, directoryFlags);
    }
    if (fd < 0) ioError("open directory");
    return fd;
}

// Most consecutive package entries share their parent. Keep that descriptor
// only, never a list of archive members. No lookup traverses a symlink.
class Destination {
    Fd root, parent;
    string cached;
public:
    explicit Destination(const char *path) : root(open(path, directoryFlags)) {
        if (root.get() < 0) ioError("open runtime root");
    }
    int openParent(const string &path) {
        if (path.empty()) return root.get();
        if (path == cached) return parent.get();
        int dir = root.get();
        size_t start = 0;
        for (;;) {
            size_t end = path.find('/', start);
            const string component = path.substr(start, end - start);
            parent.reset(directoryAt(dir, component.c_str()));
            dir = parent.get();
            if (end == string::npos) break;
            start = end + 1;
        }
        cached = path;
        return dir;
    }
};

string memberName(const char *raw) {
    if (!raw || !*raw || *raw == '/') throw runtime_error("missing or absolute entry path");
    string path(raw);
    while (path.compare(0, 2, "./") == 0) path.erase(0, 2);
    if (!path.empty() && path.back() == '/') path.pop_back();
    if (path.empty() || path == ".") return "";
    const string padded = "/" + path + "/";
    if (padded.find("/../") != string::npos || padded.find("/./") != string::npos ||
        padded.find("//") != string::npos || path.find('\\') != string::npos)
        throw runtime_error("unsafe entry path");
    return path;
}

// Only leading ".." components may go up, and only within the physical
// parent. Allowing them after another link could escape through a link chain.
// Ubuntu's absolute guest links are rebased onto the private rootfs.
string linkTarget(const string &parent, const char *raw, bool rootfs) {
    if (!raw || !*raw) throw runtime_error("empty symlink");
    const string target(raw);
    size_t depth = parent.empty() ? 0 : 1;
    for (char c : parent) if (c == '/') ++depth;
    if (target.front() == '/') {
        if (!rootfs) throw runtime_error("absolute app symlink");
        string prefix;
        for (size_t i = 0; i < depth; ++i) prefix += "../";
        const string name = memberName(raw + 1);
        if (name.empty()) throw runtime_error("invalid absolute symlink");
        return prefix + name;
    }
    size_t start = 0;
    while (target.compare(start, 3, "../") == 0) {
        if (!depth) throw runtime_error("symlink escapes runtime");
        --depth;
        start += 3;
    }
    // The Host's node_modules/@eleckoi/android-host points to "../..",
    // exactly the app root. Count the final parent component too.
    if (target.compare(start, string::npos, "..") == 0) {
        if (!depth) throw runtime_error("symlink escapes runtime");
    } else if (memberName(raw + start).empty()) {
        throw runtime_error("invalid symlink target");
    }
    return target;
}

void check(archive *reader, int status) {
    if (status != ARCHIVE_OK) {
        const char *error = archive_error_string(reader);
        throw runtime_error(error ? error : "invalid runtime archive");
    }
}

struct Cancelled {};
class Progress {
    JNIEnv *env;
    jobject callback;
    jmethodID accept;
    const jlong total;
    jlong completed = 0, next;
public:
    Progress(JNIEnv *env, jobject callback, jlong total)
        : env(env), callback(callback), accept(env->GetMethodID(env->GetObjectClass(callback), "accept", "(J)V")),
          total(total), next(total / 100) {
        if (!accept) throw Cancelled{};
    }
    void add(jlong bytes) {
        if (bytes < 0 || bytes > total - completed) throw runtime_error("exceeds unpacked size");
        completed += bytes;
        // Avoid a JNI call, Java allocation and UI wakeup for every small file.
        if (completed >= next && completed < total) {
            next = completed + (total + 99) / 100;
            env->CallVoidMethod(callback, accept, completed);
            if (env->ExceptionCheck()) throw Cancelled{};
        }
    }
    void finish() {
        if (completed != total) throw runtime_error("unpacked size mismatch");
        env->CallVoidMethod(callback, accept, total);
    }
};

void extractEntry(archive *reader, archive_entry *entry, Destination &dest, bool rootfs, Progress &progress) {
    const string name = memberName(archive_entry_pathname(entry));
    const auto type = archive_entry_filetype(entry);
    const auto size = archive_entry_size(entry);
    if (archive_entry_hardlink(entry) || archive_entry_sparse_count(entry) || size < 0 ||
        (type != AE_IFREG && size != 0) || (name.empty() && type != AE_IFDIR))
        throw runtime_error("unsupported runtime entry");
    const auto slash = name.rfind('/');
    const string parent = slash == string::npos ? "" : name.substr(0, slash);
    const char *leaf = name.c_str() + (slash == string::npos ? 0 : slash + 1);
    const int dir = dest.openParent(parent);
    const mode_t mode = archive_entry_perm(entry) & 0777;
    // This is the same allocation accounting as assemble-assets.mjs, not
    // compressed read-ahead. Don't grant setuid or setgid on extracted files.
    if (type == AE_IFDIR) {
        if (!name.empty()) {
            Fd folder(directoryAt(dir, leaf));
            if (fchmod(folder.get(), mode | (archive_entry_perm(entry) & S_ISVTX)) < 0) ioError("chmod directory");
        }
        progress.add(4096);
    } else if (type == AE_IFLNK) {
        const string target = linkTarget(parent, archive_entry_symlink(entry), rootfs);
        if (symlinkat(target.c_str(), dir, leaf) < 0) ioError("symlink");
        progress.add(4096);
    } else if (type == AE_IFREG) {
        // Git legitimately replaces ordinary files from the base image.
        Fd file(openat(dir, leaf, O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW | O_CLOEXEC, 0600));
        if (file.get() < 0) ioError("open file");
        la_int64_t written = 0;
        while (written < size) {
            const void *data;
            size_t length;
            la_int64_t offset;
            check(reader, archive_read_data_block(reader, &data, &length, &offset));
            if (offset != written || !length || length > static_cast<uint64_t>(size - written))
                throw runtime_error("invalid file extent");
            const char *cursor = static_cast<const char *>(data);
            while (length) {
                ssize_t count = write(file.get(), cursor, length);
                if (count < 0 && errno == EINTR) continue;
                if (count <= 0) ioError("write");
                length -= count;
                cursor += count;
                written += count;
                progress.add(count);
            }
        }
        if (fchmod(file.get(), mode) < 0) ioError("chmod file");
        file.finish();
        progress.add((4096 - size % 4096) % 4096);
    } else {
        throw runtime_error("special file not permitted");
    }
}

void extract(const char *input, const char *output, bool rootfs, Progress &progress, string &current) {
    Destination dest(output);
    std::unique_ptr<archive, decltype(&archive_read_free)> reader(archive_read_new(), archive_read_free);
    archive *a = reader.get();
    if (!a) throw runtime_error("cannot allocate archive reader");
    check(a, archive_read_support_filter_gzip(a));
    check(a, archive_read_support_format_tar(a));
    check(a, archive_read_open_filename(a, input, 128 * 1024));
    if (archive_filter_code(a, 0) != ARCHIVE_FILTER_GZIP) throw runtime_error("gzip required");
    archive_entry *entry = nullptr;
    for (;;) {
        int status = archive_read_next_header(a, &entry);
        if (status == ARCHIVE_EOF) break;
        const char *path = entry ? archive_entry_pathname(entry) : nullptr;
        current = path ? path : "<tar header>";
        check(a, status);
        extractEntry(a, entry, dest, rootfs, progress);
    }
    check(a, archive_read_close(a));
    progress.finish();
}
} // namespace

extern "C" JNIEXPORT jbyteArray JNICALL
Java_com_eleckoi_app_RuntimeArchiveExtractor_unpack(JNIEnv *env, jclass, jstring input, jstring output,
                                                    jboolean rootfs, jlong total, jobject callback) {
    const char *src = env->GetStringUTFChars(input, nullptr);
    if (!src) return nullptr;
    const char *dst = env->GetStringUTFChars(output, nullptr);
    jbyteArray result = nullptr;
    if (dst) {
        string current;
        try {
            Progress progress(env, callback, total);
            extract(src, dst, rootfs, progress, current);
        } catch (const Cancelled &) {
            // The original Java callback exception remains pending.
        } catch (const std::exception &e) {
            // Entry names are UTF-8, not JNI modified UTF-8.
            string message = current.empty() ? e.what() : current + ": " + e.what();
            result = env->NewByteArray(message.size());
            if (result) env->SetByteArrayRegion(result, 0, message.size(), reinterpret_cast<const jbyte *>(message.data()));
        }
        env->ReleaseStringUTFChars(output, dst);
    }
    env->ReleaseStringUTFChars(input, src);
    return result;
}
