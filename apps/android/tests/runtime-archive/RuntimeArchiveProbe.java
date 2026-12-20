package com.eleckoi.app;

import android.system.Os;
import android.system.OsConstants;
import java.io.*;
import java.security.MessageDigest;
import java.nio.file.*;
import java.util.concurrent.CancellationException;

/** Runs the real APK installer in an isolated directory under Android ART. */
public final class RuntimeArchiveProbe {
    private static void check(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
    }

    private static void checkFixtures(File root, File installations, File old, File user) throws Exception {
        for (File fixture : new File(root, "fixtures").listFiles()) {
            String expected = new String(Files.readAllBytes(new File(fixture, "error").toPath()), "UTF-8");
            try {
                RuntimeInstaller.install(installations, name -> new FileInputStream(new File(fixture, name)), event -> {});
                throw new AssertionError("Accepted " + fixture);
            } catch (IOException error) {
                check(error.getMessage().contains("runtime/node.archive") && error.getMessage().contains(expected),
                    fixture + " failed for the wrong reason: " + error);
                check(installations.list().length == 1 && old.isDirectory() && user.isDirectory(), "Failure cleanup");
            }
            System.out.println("Rejected " + fixture.getName());
        }
    }

    // Check every final entry after the Git overlay and resolver mount preparation.
    private static void verifyFiles(File root, File directory) throws Exception {
        byte[] buffer = new byte[65536];
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        MessageDigest file = MessageDigest.getInstance("SHA-256");
        int count = 0;
        try (BufferedReader inventory = Files.newBufferedReader(new File(root, "inventory").toPath())) {
            String line;
            while ((line = inventory.readLine()) != null) {
                String[] fields = line.split("\t", 3);
                String path = new File(directory, fields[2]).getPath();
                int mode = Os.lstat(path).st_mode;
                if (fields[0].equals("link")) {
                    check(OsConstants.S_ISLNK(mode) && Os.readlink(path).equals(fields[1]), path);
                } else {
                    check((mode & 07777) == Integer.parseInt(fields[1], 8), "mode: " + path);
                    if (fields[0].equals("file")) {
                        check(OsConstants.S_ISREG(mode), path);
                        try (InputStream input = new FileInputStream(path)) {
                            int length;
                            while ((length = input.read(buffer)) != -1) file.update(buffer, 0, length);
                            digest.update(file.digest());
                        }
                    } else check(OsConstants.S_ISDIR(mode), path);
                }
                count++;
            }
        }
        System.out.println("Verified entries=" + count + " sha256=" + RuntimeInstaller.hex(digest.digest()));
    }

    public static void main(String[] args) throws Exception {
        File root = new File(args[0]);
        File installations = new File(root, "installations");
        Files.createDirectory(installations.toPath());
        File old = new File(installations, "11111111111111111111");
        Files.createDirectory(old.toPath());
        File user = new File(root, "data");
        Files.createDirectory(user.toPath());
        checkFixtures(root, installations, old, user);
        RuntimeInstaller.Assets assets = name -> new FileInputStream(new File(root, name));
        try {
            RuntimeInstaller.install(installations, assets, event -> {
                if (event.stage == RuntimeInstallProgress.Stage.EXTRACTING && event.percent() > 0)
                    throw new CancellationException("probe");
            });
            throw new AssertionError("Cancellation ignored");
        } catch (CancellationException expected) {
            check(installations.list().length == 1 && old.isDirectory() && user.isDirectory(), "Cancellation cleanup");
        }

        int[] calls = new int[4], last = new int[4];
        RuntimeInstaller.Installation result = RuntimeInstaller.install(installations, assets, event -> {
            if (event.stage != RuntimeInstallProgress.Stage.EXTRACTING) return;
            int i = event.archiveNumber - 1;
            check(event.percent() >= last[i], "progress reversed");
            last[i] = event.percent();
            calls[i]++;
            if (last[i] == 100) System.out.println("Archive " + (i+1) + " complete, callbacks=" + calls[i]);
        });
        for (int i=0; i<4; ++i) check(last[i] == 100 && calls[i] <= 102, "progress missing or too frequent");
        verifyFiles(root, result.directory);
        check(new File(result.rootfs, "usr/bin/node").canExecute(), "Node lost execute permission");
        check(new File(result.rootfs, "usr/bin/git").canExecute(), "Git lost execute permission");
        check(new File(result.rootfs, "usr/bin/awk").getCanonicalFile().equals(new File(result.rootfs, "usr/bin/mawk")), "guest link");
        check(old.isDirectory() && user.isDirectory(), "existing data was removed");
        RuntimeInstaller.install(installations, name -> {
            check(name.equals("runtime/manifest.json"), "re-extracted a cached installation");
            return assets.open(name);
        }, event -> { throw new AssertionError("cached installation reported extraction"); });
        System.out.println("Installed and reopened " + result.directory.getName());
    }
}
