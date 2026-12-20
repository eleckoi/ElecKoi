package com.eleckoi.app;

/** Copy uses compressed bytes. Extraction uses the allocation units in the manifest. */
final class RuntimeInstallProgress {
    enum Stage { COPYING, EXTRACTING, CHECKING, STARTING }
    final Stage stage;
    final int archiveNumber, archiveCount;
    final long completedBytes, totalBytes;

    private RuntimeInstallProgress(Stage stage, int number, int count, long completed, long total) {
        if ((stage == Stage.COPYING || stage == Stage.EXTRACTING)
                && (number < 1 || number > count || total <= 0 || completed < 0 || completed > total))
            throw new IllegalArgumentException("Invalid runtime archive progress");
        this.stage = stage; archiveNumber = number; archiveCount = count;
        completedBytes = completed; totalBytes = total;
    }
    static RuntimeInstallProgress copying(int number, int count, long copied, long total) {
        return new RuntimeInstallProgress(Stage.COPYING, number, count, copied, total);
    }
    static RuntimeInstallProgress extracting(int number, int count, long written, long total) {
        return new RuntimeInstallProgress(Stage.EXTRACTING, number, count, written, total);
    }
    static RuntimeInstallProgress checking() { return new RuntimeInstallProgress(Stage.CHECKING, 0, 0, 0, 0); }
    static RuntimeInstallProgress starting() { return new RuntimeInstallProgress(Stage.STARTING, 0, 0, 0, 0); }
    boolean indeterminate() { return totalBytes == 0; }
    int percent() { return indeterminate() ? 0 : (int) (100.0 * completedBytes / totalBytes); }
    String message() {
        switch (stage) {
            case COPYING: return "准备本地资源（" + archiveNumber + "/" + archiveCount + "）";
            case EXTRACTING: return "解压本地资源（" + archiveNumber + "/" + archiveCount + "）";
            case CHECKING: return "检查运行环境";
            case STARTING: return "正在启动…";
            default: throw new IllegalStateException("Unknown runtime installation stage");
        }
    }
}
