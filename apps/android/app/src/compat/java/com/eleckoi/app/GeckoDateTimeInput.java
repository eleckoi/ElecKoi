package com.eleckoi.app;

import android.app.DatePickerDialog;
import android.app.Dialog;
import android.app.TimePickerDialog;
import android.content.Context;
import android.text.InputType;
import android.text.format.DateFormat;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import org.mozilla.geckoview.GeckoSession.PromptDelegate.DateTimePrompt;
import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.format.ResolverStyle;
import java.time.format.SignStyle;
import java.time.temporal.ChronoField;
import java.time.temporal.WeekFields;
import java.util.Locale;
import java.util.regex.Pattern;

/** Edits Gecko's ISO form values, including week years and optional time seconds. */
final class GeckoDateTimeInput {
    private static final DateTimeFormatter DATE = year().appendPattern("-MM-dd").toFormatter(Locale.ROOT).withResolverStyle(ResolverStyle.STRICT);
    private static final DateTimeFormatter MONTH = year().appendPattern("-MM").parseDefaulting(ChronoField.DAY_OF_MONTH, 1)
        .toFormatter(Locale.ROOT).withResolverStyle(ResolverStyle.STRICT);
    private static final DateTimeFormatter CLOCK = DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT);
    private static final Pattern WEEK = Pattern.compile("([0-9]{4,9})-W([0-9]{2})");
    private static final Pattern TIME = Pattern.compile("[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\\.[0-9]{1,3})?)?");
    private static final LocalDate NO_DATE = LocalDate.ofEpochDay(0);

    final LinearLayout view;
    private final EditText text;
    private final Context context;
    private final DateTimePrompt prompt;
    private final int theme;
    private Dialog picker;

    GeckoDateTimeInput(Context context, DateTimePrompt prompt, int theme) {
        this.context = context;
        this.prompt = prompt;
        this.theme = theme;
        view = new LinearLayout(context);
        view.setOrientation(LinearLayout.VERTICAL);
        view.setFocusableInTouchMode(true);
        int padding = Math.round(24 * context.getResources().getDisplayMetrics().density);
        view.setPaddingRelative(padding, 0, padding, 0);
        text = new EditText(context);
        text.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        text.setSingleLine(true);
        text.setHint(hint(prompt.type));
        text.setText(prompt.defaultValue);
        view.addView(text);
        if (prompt.type != DateTimePrompt.Type.TIME) addButton(R.string.gecko_pick_date, this::pickDate);
        if (prompt.type == DateTimePrompt.Type.TIME || prompt.type == DateTimePrompt.Type.DATETIME_LOCAL) addButton(R.string.gecko_pick_time, this::pickTime);
        view.requestFocus();
    }

    private void addButton(int label, Runnable action) {
        var button = new Button(context);
        button.setText(label);
        button.setOnClickListener(ignored -> action.run());
        view.addView(button);
    }

    private void pickDate() {
        Value value = current();
        LocalDate initial = value.date;
        // Android's calendar dialog is a convenience for ordinary years; the field accepts the full ISO value.
        if (initial.getYear() < 1 || initial.getYear() > 9999) initial = LocalDate.now();
        var dialog = new DatePickerDialog(context, theme, (ignored, y, m, d) -> {
            LocalDate date = LocalDate.of(y, m + 1, d);
            text.setText(format(prompt.type, date, value.time));
        }, initial.getYear(), initial.getMonthValue() - 1, initial.getDayOfMonth());
        showPicker(dialog);
    }

    private void pickTime() {
        Value value = current();
        var dialog = new TimePickerDialog(context, theme, (ignored, hour, minute) -> {
            LocalTime time = value.time.withHour(hour).withMinute(minute);
            text.setText(format(prompt.type, value.date, time));
        }, value.time.getHour(), value.time.getMinute(), DateFormat.is24HourFormat(context));
        showPicker(dialog);
    }

    private Value current() {
        Value value = parse(prompt.type, text.getText().toString().trim());
        return value == null ? new Value(LocalDate.now(), LocalTime.now().withSecond(0).withNano(0)) : value;
    }

    private void showPicker(Dialog dialog) {
        picker = dialog;
        dialog.setOnDismissListener(ignored -> { if (picker == dialog) picker = null; });
        dialog.show();
    }

    void dismissPicker() { if (picker != null) picker.dismiss(); }

    String read() {
        String raw = text.getText().toString().trim();
        Value value = parse(prompt.type, raw);
        if (value == null) {
            text.setError(context.getString(R.string.gecko_date_time_format, hint(prompt.type)));
            text.requestFocus();
            return null;
        }
        Value min = parse(prompt.type, prompt.minValue), max = parse(prompt.type, prompt.maxValue);
        boolean below = min != null && value.compareTo(min) < 0;
        boolean above = max != null && value.compareTo(max) > 0;
        boolean wraps = prompt.type == DateTimePrompt.Type.TIME && min != null && max != null && min.compareTo(max) > 0;
        if (wraps ? below && above : below || above) {
            text.setError(context.getString(R.string.gecko_date_time_range));
            text.requestFocus();
            return null;
        }
        return format(prompt.type, value.date, value.time);
    }

    private static DateTimeFormatterBuilder year() {
        return new DateTimeFormatterBuilder().appendValue(ChronoField.YEAR, 4, 9, SignStyle.NOT_NEGATIVE);
    }

    private static String hint(int type) {
        return switch (type) {
            case DateTimePrompt.Type.DATE -> "YYYY-MM-DD";
            case DateTimePrompt.Type.MONTH -> "YYYY-MM";
            case DateTimePrompt.Type.WEEK -> "YYYY-Www";
            case DateTimePrompt.Type.TIME -> "HH:mm";
            default -> "YYYY-MM-DDTHH:mm";
        };
    }

    private static Value parse(int type, String value) {
        if (value == null || value.isEmpty()) return null;
        try {
            LocalDate date = NO_DATE;
            LocalTime time = LocalTime.MIDNIGHT;
            switch (type) {
                case DateTimePrompt.Type.DATE -> date = LocalDate.parse(value, DATE);
                case DateTimePrompt.Type.MONTH -> date = LocalDate.parse(value, MONTH);
                case DateTimePrompt.Type.WEEK -> {
                    var match = WEEK.matcher(value);
                    if (!match.matches()) return null;
                    int year = Integer.parseInt(match.group(1));
                    int week = Integer.parseInt(match.group(2));
                    date = LocalDate.of(year, 1, 4).with(DayOfWeek.MONDAY).plusWeeks(week - 1);
                    if (week < 1 || date.get(WeekFields.ISO.weekBasedYear()) != year) return null;
                }
                case DateTimePrompt.Type.TIME -> time = parseTime(value);
                case DateTimePrompt.Type.DATETIME_LOCAL -> {
                    String[] parts = value.split("[T ]", -1);
                    if (parts.length != 2) return null;
                    date = LocalDate.parse(parts[0], DATE);
                    time = parseTime(parts[1]);
                }
                default -> { return null; }
            }
            return time != null && date.getYear() > 0 ? new Value(date, time) : null;
        } catch (DateTimeException invalid) { return null; }
    }

    private static LocalTime parseTime(String value) {
        return TIME.matcher(value).matches() ? LocalTime.parse(value) : null;
    }

    private static String format(int type, LocalDate date, LocalTime time) {
        return switch (type) {
            case DateTimePrompt.Type.DATE -> DATE.format(date);
            case DateTimePrompt.Type.MONTH -> MONTH.format(date);
            case DateTimePrompt.Type.WEEK -> String.format(Locale.ROOT, "%04d-W%02d",
                date.get(WeekFields.ISO.weekBasedYear()), date.get(WeekFields.ISO.weekOfWeekBasedYear()));
            case DateTimePrompt.Type.TIME -> formatTime(time);
            default -> DATE.format(date) + "T" + formatTime(time);
        };
    }

    private static String formatTime(LocalTime time) {
        if (time.getNano() == 0) return time.toString();
        String fraction = String.format(Locale.ROOT, "%03d", time.getNano() / 1_000_000).replaceFirst("0+$", "");
        return CLOCK.format(time) + String.format(Locale.ROOT, ":%02d.", time.getSecond()) + fraction;
    }

    private static final class Value implements Comparable<Value> {
        final LocalDate date;
        final LocalTime time;
        Value(LocalDate date, LocalTime time) { this.date = date; this.time = time; }
        @Override public int compareTo(Value other) {
            int days = date.compareTo(other.date);
            return days == 0 ? time.compareTo(other.time) : days;
        }
    }
}
