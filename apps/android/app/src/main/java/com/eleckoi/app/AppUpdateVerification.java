package com.eleckoi.app;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

final class AppUpdateVerification {
    private AppUpdateVerification() {}

    static void copyVerified(InputStream input, OutputStream output, long expectedBytes, String expectedSha256)
            throws IOException, NoSuchAlgorithmException {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[65536];
        long total = 0;
        int count;
        while ((count = input.read(buffer)) != -1) {
            total += count;
            if (total > expectedBytes) throw new IOException("APK 大小与更新清单不一致。");
            digest.update(buffer, 0, count);
            output.write(buffer, 0, count);
        }
        if (total != expectedBytes) throw new IOException("APK 大小与更新清单不一致。");
        StringBuilder actual = new StringBuilder(64);
        for (byte value : digest.digest()) {
            actual.append(Character.forDigit((value >>> 4) & 15, 16));
            actual.append(Character.forDigit(value & 15, 16));
        }
        if (!actual.toString().equals(expectedSha256)) throw new IOException("APK 校验失败，请重新下载。");
    }
}
