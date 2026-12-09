package com.eleckoi.app;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.junit.Test;
import static org.junit.Assert.*;

public class AppUpdateVerificationTest {
    private static final byte[] APK = "abc".getBytes(StandardCharsets.UTF_8);
    private static final String SHA = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    private static byte[] copy(byte[] input, long expectedBytes, String sha) throws Exception {
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        AppUpdateVerification.copyVerified(new ByteArrayInputStream(input),result,expectedBytes,sha);
        return result.toByteArray();
    }

    @Test public void copiesOnlyMatchingContent() throws Exception {
        assertArrayEquals(APK,copy(APK,APK.length,SHA));
        assertThrows(IOException.class,() -> copy(new byte[] { 'a', 'b', 'd' },APK.length,SHA));
    }

    @Test public void rejectsTruncatedAndOversizedDownloads() {
        assertThrows(IOException.class,() -> copy(new byte[] { 'a', 'b' },APK.length,SHA));
        assertThrows(IOException.class,() -> copy(new byte[] { 'a', 'b', 'c', 'd' },APK.length,SHA));
    }
}
