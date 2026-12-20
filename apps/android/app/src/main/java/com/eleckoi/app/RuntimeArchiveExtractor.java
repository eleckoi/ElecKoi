package com.eleckoi.app;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.function.LongConsumer;

/** Extracts one verified APK asset into its private, unpublished installation. */
final class RuntimeArchiveExtractor {
    private RuntimeArchiveExtractor() {}

    static void extract(File archive, File destination, long unpackedBytes, LongConsumer progress) throws IOException {
        if (unpackedBytes <= 0) throw new IOException("Invalid unpacked archive size");
        try {
            System.loadLibrary("eleckoi_archive");
            progress.accept(0);
            byte[] failure = unpack(archive.getAbsolutePath(), destination.getAbsolutePath(),
                destination.getName().equals("rootfs"), unpackedBytes, progress);
            if (failure != null) throw new IOException(new String(failure, StandardCharsets.UTF_8));
        } catch (UnsatisfiedLinkError error) {
            throw new IOException("无法加载内置解压器：" + error.getMessage(), error);
        }
    }

    private static native byte[] unpack(String archive, String destination, boolean rootfs,
                                        long unpackedBytes, LongConsumer progress);
}
