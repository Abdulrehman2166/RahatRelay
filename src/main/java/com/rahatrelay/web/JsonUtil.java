package com.rahatrelay.web;

import java.util.*;

/** Tiny JSON helper (no external libs). Supports the small shapes used by this app. */
public final class JsonUtil {
    private JsonUtil() {}

    public static String esc(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '\\' -> sb.append("\\\\");
                case '"' -> sb.append("\\\"");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 32) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
                }
            }
        }
        return sb.toString();
    }

    public static String quote(String s) {
        return "\"" + esc(s) + "\"";
    }

    public static String obj(Map<String, Object> map) {
        StringBuilder sb = new StringBuilder("{");
        boolean first = true;
        for (Map.Entry<String, Object> e : map.entrySet()) {
            if (!first) sb.append(',');
            first = false;
            sb.append(quote(e.getKey())).append(':').append(val(e.getValue()));
        }
        sb.append('}');
        return sb.toString();
    }

    public static String arr(List<?> list) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append(val(list.get(i)));
        }
        sb.append(']');
        return sb.toString();
    }

    @SuppressWarnings("unchecked")
    public static String val(Object v) {
        if (v == null) return "null";
        if (v instanceof String s) return quote(s);
        if (v instanceof Number || v instanceof Boolean) return String.valueOf(v);
        if (v instanceof Map<?, ?> m) return obj((Map<String, Object>) m);
        if (v instanceof List<?> l) return arr(l);
        return quote(String.valueOf(v));
    }

    /** Parses a JSON object string (including nested objects and arrays). */
    public static Map<String, Object> parseObject(String json) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (json == null) return out;
        String s = json.trim();
        if (s.startsWith("{") && s.endsWith("}")) {
            s = s.substring(1, s.length() - 1).trim();
        } else {
            return out;
        }
        if (s.isEmpty()) return out;

        List<String> parts = splitTopLevel(s);
        for (String part : parts) {
            int colon = findColon(part);
            if (colon < 0) continue;
            String key = unquote(part.substring(0, colon).trim());
            String raw = part.substring(colon + 1).trim();
            out.put(key, parseValue(raw));
        }
        return out;
    }

    /** Backwards-compatible entry point used across API handlers. */
    public static Map<String, Object> parseFlatObject(String json) {
        return parseObject(json);
    }

    /** Parses a JSON array string into a mutable list. */
    public static List<Object> parseArray(String json) {
        List<Object> out = new ArrayList<>();
        if (json == null) return out;
        String s = json.trim();
        if (s.startsWith("[") && s.endsWith("]")) {
            s = s.substring(1, s.length() - 1).trim();
        } else {
            return out;
        }
        if (s.isEmpty()) return out;
        for (String item : splitTopLevel(s)) {
            String trimmed = item.trim();
            if (!trimmed.isEmpty()) out.add(parseValue(trimmed));
        }
        return out;
    }

    private static boolean isUnescapedQuote(String s, int index) {
        if (s.charAt(index) != '"') return false;
        int backslashes = 0;
        for (int j = index - 1; j >= 0 && s.charAt(j) == '\\'; j--) {
            backslashes++;
        }
        return (backslashes % 2) == 0;
    }

    private static List<String> splitTopLevel(String s) {
        List<String> parts = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        boolean inStr = false;
        int depth = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (isUnescapedQuote(s, i)) inStr = !inStr;
            if (!inStr) {
                if (c == '{' || c == '[') depth++;
                if (c == '}' || c == ']') depth--;
                if (c == ',' && depth == 0) { parts.add(cur.toString()); cur.setLength(0); continue; }
            }
            cur.append(c);
        }
        if (cur.length() > 0) parts.add(cur.toString());
        return parts;
    }

    private static int findColon(String s) {
        boolean inStr = false;
        int depth = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (isUnescapedQuote(s, i)) inStr = !inStr;
            if (!inStr) {
                if (c == '{' || c == '[') depth++;
                if (c == '}' || c == ']') depth--;
                if (c == ':' && depth == 0) return i;
            }
        }
        return -1;
    }

    public static Object parseValue(String raw) {
        if (raw == null) return null;
        String s = raw.trim();
        if (s.equals("null")) return null;
        if (s.equals("true")) return Boolean.TRUE;
        if (s.equals("false")) return Boolean.FALSE;
        if (s.startsWith("\"") && s.endsWith("\"")) return unquote(s);
        if (s.startsWith("{") && s.endsWith("}")) return parseObject(s);
        if (s.startsWith("[") && s.endsWith("]")) return parseArray(s);
        try {
            if (s.contains(".") || s.contains("e") || s.contains("E")) return Double.parseDouble(s);
            return Long.parseLong(s);
        } catch (NumberFormatException e) {
            return s;
        }
    }

    private static String unquote(String s) {
        s = s.trim();
        if (s.startsWith("\"") && s.endsWith("\"") && s.length() >= 2) {
            s = s.substring(1, s.length() - 1);
        }
        StringBuilder out = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\' && i + 1 < s.length()) {
                char next = s.charAt(++i);
                switch (next) {
                    case '"' -> out.append('"');
                    case '\\' -> out.append('\\');
                    case '/' -> out.append('/');
                    case 'n' -> out.append('\n');
                    case 'r' -> out.append('\r');
                    case 't' -> out.append('\t');
                    case 'b' -> out.append('\b');
                    case 'f' -> out.append('\f');
                    case 'u' -> {
                        if (i + 4 < s.length()) {
                            String hex = s.substring(i + 1, i + 5);
                            out.append((char) Integer.parseInt(hex, 16));
                            i += 4;
                        } else {
                            out.append('u');
                        }
                    }
                    default -> out.append(next);
                }
            } else {
                out.append(c);
            }
        }
        return out.toString();
    }
}
