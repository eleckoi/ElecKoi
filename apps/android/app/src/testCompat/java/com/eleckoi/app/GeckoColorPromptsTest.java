package com.eleckoi.app;

import java.util.List;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class GeckoColorPromptsTest {
    @Test public void acceptsRgbColorsAndNormalizesTheGeckoResponse() {
        assertEquals("#336699", GeckoColorPrompts.normalizeColor("#336699"));
        assertEquals("#12abef", GeckoColorPrompts.normalizeColor(" 12ABEF "));
        assertEquals("#000000", GeckoColorPrompts.normalizeColor("000000"));
        assertEquals("#ffffff", GeckoColorPrompts.normalizeColor("#FFFFFF"));
    }

    @Test public void rejectsIncompleteOrInvalidRgbInput() {
        for (String value : new String[] {null, "", "#123", "#12345", "#12345678", "#g12345"}) {
            assertNull(value, GeckoColorPrompts.normalizeColor(value));
        }
    }

    @Test public void formatsSliderColorsAsSixDigitRgbForGecko() {
        assertEquals("#0039a6", GeckoColorPrompts.rgbHex(0xff0039a6));
        assertEquals("#000000", GeckoColorPrompts.rgbHex(0xff000000));
        assertEquals("#ffffff", GeckoColorPrompts.rgbHex(0xffffffff));
    }

    @Test public void keepsPageColorSuggestionsInOrderAndFallsBackToDefaultColors() {
        assertEquals(List.of("#abcdef", "#102030"), GeckoColorPrompts.palette(
            new String[] {"#ABCDEF", "#abcdef", "#102030", "invalid"}));
        assertTrue(GeckoColorPrompts.palette(null).containsAll(List.of("#000000", "#ffffff")));
        assertEquals(GeckoColorPrompts.palette(null), GeckoColorPrompts.palette(new String[] {"invalid"}));
    }
}
