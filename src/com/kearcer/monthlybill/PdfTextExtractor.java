package com.kearcer.monthlybill;

import java.io.ByteArrayOutputStream;
import java.nio.charset.Charset;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.Inflater;

/**
 * 纯 Java 离线 PDF 文本提取器（零第三方依赖），针对银行流水 PDF（如农行/招行/工行/iText/Chromium 生成）设计：
 * - 支持 FlateDecode（含 PNG Predictor）与 PDF 1.5+ ObjStm 对象流
 * - 支持空用户密码的 RC4 权限加密（银行常见“禁止编辑/打印”加密）
 * - 支持 CIDFont / Type0 / ToUnicode CMap（beginbfchar / beginbfrange）与 GBK / UTF-16BE 中文解码
 * - 按页面顺序与坐标重建行列文本，确保表格列不乱序
 */
public final class PdfTextExtractor {
    private static final Charset LATIN1 = Charset.forName("ISO-8859-1");
    private static final Charset UTF16BE = Charset.forName("UTF-16BE");
    private static final Charset GBK = Charset.isSupported("GBK") ? Charset.forName("GBK") : Charset.forName("UTF-8");
    private static final byte[] PDF_PAD = new byte[]{
        (byte)0x28,(byte)0xBF,(byte)0x4E,(byte)0x5E,(byte)0x4E,(byte)0x75,(byte)0x8A,(byte)0x41,
        (byte)0x64,(byte)0x00,(byte)0x4E,(byte)0x56,(byte)0xFF,(byte)0xFA,(byte)0x01,(byte)0x08,
        (byte)0x2E,(byte)0x2E,(byte)0x00,(byte)0xB6,(byte)0xD0,(byte)0x68,(byte)0x3E,(byte)0x80,
        (byte)0x2F,(byte)0x0C,(byte)0xA9,(byte)0xFE,(byte)0x64,(byte)0x53,(byte)0x69,(byte)0x7A
    };

    private static final class PdfObj {
        final int num, gen;
        final String dict;      // 对象头（字典或值，ISO-8859-1）
        final byte[] rawStream; // 原始流字节（若有）
        byte[] decoded;         // 解密并解压后的流
        PdfObj(int num, int gen, String dict, byte[] rawStream) {
            this.num = num; this.gen = gen; this.dict = dict; this.rawStream = rawStream;
        }
    }

    private static final class CMap {
        final Map<Integer, String> map = new HashMap<Integer, String>();
        int codeLen = 2; // 默认 2 字节（CIDFont）
        boolean has1Byte = false, has2Byte = false;
    }

    private static final class Frag {
        final float x, y, fs;
        final String text;
        final int seq;
        Frag(float x, float y, float fs, String text, int seq) {
            this.x = x; this.y = y; this.fs = fs; this.text = text; this.seq = seq;
        }
        float estWidth() {
            float w = 0f;
            for (int i = 0; i < text.length(); i++) {
                char c = text.charAt(i);
                w += (c > 0x7F ? fs * 0.95f : (c == ' ' ? fs * 0.3f : fs * 0.52f));
            }
            return w;
        }
    }

    private final byte[] pdf;
    private final String pdfStr;
    private final Map<Integer, PdfObj> objs = new HashMap<Integer, PdfObj>();
    private final Map<Integer, CMap> fontCMaps = new HashMap<Integer, CMap>();
    private final CMap fallbackCMap = new CMap();
    private byte[] encKey = null;
    private int encObjNum = -1;

    private PdfTextExtractor(byte[] pdf) {
        this.pdf = pdf;
        this.pdfStr = new String(pdf, LATIN1);
    }

    public static String extract(byte[] pdfBytes) throws Exception {
        if (pdfBytes == null || pdfBytes.length < 16) throw new Exception("PDF 文件无效");
        return new PdfTextExtractor(pdfBytes).runText();
    }

    public static String extractStructuredJson(byte[] pdfBytes) throws Exception {
        if (pdfBytes == null || pdfBytes.length < 16) throw new Exception("PDF 文件无效");
        return new PdfTextExtractor(pdfBytes).runStructured();
    }

    private List<List<Frag>> extractPages() throws Exception {
        parseAllIndirectObjects();
        initEncryptionIfAny();
        unpackObjectStreams();
        parseAllToUnicodeCMaps();

        List<Integer> pages = findPageObjectNumbers();
        if (pages.isEmpty()) {
            List<Integer> nums = new ArrayList<Integer>(objs.keySet());
            Collections.sort(nums);
            for (int n : nums) {
                PdfObj o = objs.get(n);
                if (isPageDict(o.dict)) pages.add(n);
            }
        }
        List<List<Frag>> allPages = new ArrayList<List<Frag>>();
        for (int p = 0; p < pages.size(); p++) {
            PdfObj page = objs.get(pages.get(p));
            if (page == null) continue;
            Map<String, Integer> fontMap = resolveFonts(page, new HashSet<Integer>());
            Map<String, Integer> xobjMap = resolveXObjects(page, new HashSet<Integer>());
            List<byte[]> streams = collectPageStreams(page);
            List<Frag> frags = new ArrayList<Frag>();
            int[] seq = new int[]{0};
            for (byte[] st : streams) {
                if (st != null && st.length > 0) parseContentStream(st, fontMap, xobjMap, frags, seq, 0);
            }
            allPages.add(frags);
        }
        return allPages;
    }

    private String runText() throws Exception {
        List<List<Frag>> allPages = extractPages();
        StringBuilder out = new StringBuilder();
        for (int p = 0; p < allPages.size(); p++) {
            if (p > 0) out.append('\n');
            out.append(reconstructPage(allPages.get(p)));
        }
        return out.toString();
    }

    private String runStructured() throws Exception {
        List<List<Frag>> allPages = extractPages();
        StringBuilder sb = new StringBuilder(16384);
        sb.append("{\"text\":");
        StringBuilder textOut = new StringBuilder();
        for (int p = 0; p < allPages.size(); p++) {
            if (p > 0) textOut.append('\n');
            textOut.append(reconstructPage(allPages.get(p)));
        }
        appendJsonString(sb, textOut.toString());
        sb.append(",\"pages\":[");
        for (int p = 0; p < allPages.size(); p++) {
            if (p > 0) sb.append(',');
            sb.append('[');
            List<Frag> frags = allPages.get(p);
            for (int i = 0; i < frags.size(); i++) {
                Frag f = frags.get(i);
                if (i > 0) sb.append(',');
                sb.append('[').append(Math.round(f.x * 10f) / 10f).append(',')
                  .append(Math.round(f.y * 10f) / 10f).append(',')
                  .append(Math.round(f.fs * 10f) / 10f).append(',');
                appendJsonString(sb, f.text);
                sb.append(']');
            }
            sb.append(']');
        }
        sb.append("]}");
        return sb.toString();
    }

    private static void appendJsonString(StringBuilder sb, String s) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"') sb.append("\\\"");
            else if (c == '\\') sb.append("\\\\");
            else if (c == '\n') sb.append("\\n");
            else if (c == '\r') sb.append("\\r");
            else if (c == '\t') sb.append("\\t");
            else if (c < 0x20) sb.append(String.format("\\u%04x", (int)c));
            else sb.append(c);
        }
        sb.append('"');
    }

    /* ------------------------------------------------------------------ 1. 扫描全部间接对象 */
    private void parseAllIndirectObjects() {
        Pattern pat = Pattern.compile("(?m)(?:^|[\\r\\n\\s])(\\d+)\\s+(\\d+)\\s+obj\\b");
        Matcher m = pat.matcher(pdfStr);
        while (m.find()) {
            int num = Integer.parseInt(m.group(1));
            int gen = Integer.parseInt(m.group(2));
            int bodyStart = m.end();
            int endObj = findEndObj(bodyStart);
            if (endObj < 0) continue;
            int stKw = findStreamKeyword(bodyStart, endObj);
            if (stKw >= 0) {
                String dict = pdfStr.substring(bodyStart, stKw).trim();
                int dataStart = stKw + 6;
                if (dataStart < pdf.length && pdf[dataStart] == '\r') dataStart++;
                if (dataStart < pdf.length && pdf[dataStart] == '\n') dataStart++;
                int dataEnd = findEndStream(dataStart, endObj, dict);
                if (dataEnd >= dataStart) {
                    byte[] raw = new byte[dataEnd - dataStart];
                    System.arraycopy(pdf, dataStart, raw, 0, raw.length);
                    objs.put(num, new PdfObj(num, gen, dict, raw));
                } else {
                    objs.put(num, new PdfObj(num, gen, dict, null));
                }
            } else {
                String dict = pdfStr.substring(bodyStart, endObj).trim();
                objs.put(num, new PdfObj(num, gen, dict, null));
            }
        }
    }

    private int findEndObj(int from) {
        int idx = pdfStr.indexOf("endobj", from);
        return idx;
    }

    private int findStreamKeyword(int from, int limit) {
        // 寻找紧接在字典/空白后的 stream\r\n 或 stream\n
        int i = from;
        while (i < limit) {
            int p = pdfStr.indexOf("stream", i);
            if (p < 0 || p >= limit) return -1;
            boolean leftOk = (p == from) || isWsOrDelim(pdf[p - 1]);
            int after = p + 6;
            boolean rightOk = after < limit && (pdf[after] == '\n' || (pdf[after] == '\r' && after + 1 < limit && pdf[after + 1] == '\n'));
            if (leftOk && rightOk) return p;
            i = p + 6;
        }
        return -1;
    }

    private int findEndStream(int dataStart, int endObj, String dict) {
        // 优先尝试字典中的直接整数 /Length
        Matcher lm = Pattern.compile("/Length\\s+(\\d+)(?!\\s+\\d+\\s+R)").matcher(dict);
        if (lm.find()) {
            int len = Integer.parseInt(lm.group(1));
            if (len >= 0 && dataStart + len <= endObj) {
                int check = dataStart + len;
                while (check < endObj && (pdf[check] == '\r' || pdf[check] == '\n' || pdf[check] == ' ')) check++;
                if (check + 9 <= pdf.length && pdfStr.startsWith("endstream", check)) {
                    return dataStart + len;
                }
            }
        }
        int es = pdfStr.lastIndexOf("endstream", endObj);
        if (es < dataStart) return -1;
        while (es > dataStart && (pdf[es - 1] == '\n' || pdf[es - 1] == '\r')) es--;
        return es;
    }

    private boolean isWsOrDelim(byte b) {
        return b == ' ' || b == '\t' || b == '\r' || b == '\n' || b == '>' || b == ']';
    }

    /* ------------------------------------------------------------------ 2. RC4 空用户密码解密 */
    private void initEncryptionIfAny() {
        Matcher em = Pattern.compile("/Encrypt\\s+(\\d+)\\s+\\d+\\s+R").matcher(pdfStr);
        int lastEnc = -1;
        while (em.find()) lastEnc = Integer.parseInt(em.group(1));
        if (lastEnc < 0) return;
        PdfObj encObj = objs.get(lastEnc);
        if (encObj == null) return;
        encObjNum = lastEnc;
        int v = parseIntField(encObj.dict, "/V", 0);
        int r = parseIntField(encObj.dict, "/R", 0);
        if (v != 1 && v != 2) return; // 仅处理标准 RC4 (V=1/2)
        int keyBits = parseIntField(encObj.dict, "/Length", v == 1 ? 40 : 128);
        int keyLen = Math.max(5, Math.min(16, keyBits / 8));
        byte[] oVal = parseStringBytes(encObj.dict, "/O");
        int pVal = parseIntField(encObj.dict, "/P", 0);
        byte[] id0 = parseFirstId();
        if (oVal == null || id0 == null) return;
        try {
            MessageDigest md5 = MessageDigest.getInstance("MD5");
            md5.update(PDF_PAD); // 空用户密码 -> 全 32 字节标准填充
            md5.update(oVal);
            md5.update((byte)(pVal & 0xFF));
            md5.update((byte)((pVal >>> 8) & 0xFF));
            md5.update((byte)((pVal >>> 16) & 0xFF));
            md5.update((byte)((pVal >>> 24) & 0xFF));
            md5.update(id0);
            if (r >= 4 && encObj.dict.contains("/EncryptMetadata false")) {
                md5.update(new byte[]{(byte)0xFF,(byte)0xFF,(byte)0xFF,(byte)0xFF});
            }
            byte[] digest = md5.digest();
            if (r >= 3) {
                for (int i = 0; i < 50; i++) {
                    md5.reset();
                    md5.update(digest, 0, keyLen);
                    digest = md5.digest();
                }
            }
            encKey = new byte[keyLen];
            System.arraycopy(digest, 0, encKey, 0, keyLen);
        } catch (Exception ignored) { }
    }

    private byte[] parseFirstId() {
        Matcher m = Pattern.compile("/ID\\s*\\[\\s*(<([0-9A-Fa-f]+)>|\\(([^)]*)\\))").matcher(pdfStr);
        byte[] res = null;
        while (m.find()) {
            if (m.group(2) != null) res = hexToBytes(m.group(2));
            else if (m.group(3) != null) res = unescapeLiteral(m.group(3));
        }
        return res;
    }

    private byte[] parseStringBytes(String dict, String key) {
        int idx = dict.indexOf(key);
        if (idx < 0) return null;
        int i = idx + key.length();
        while (i < dict.length() && Character.isWhitespace(dict.charAt(i))) i++;
        if (i >= dict.length()) return null;
        if (dict.charAt(i) == '<') {
            int e = dict.indexOf('>', i + 1);
            return e > i ? hexToBytes(dict.substring(i + 1, e)) : null;
        }
        if (dict.charAt(i) == '(') {
            StringBuilder sb = new StringBuilder();
            int depth = 1; i++;
            while (i < dict.length() && depth > 0) {
                char c = dict.charAt(i++);
                if (c == '\\' && i < dict.length()) { sb.append(c).append(dict.charAt(i++)); continue; }
                if (c == '(') depth++;
                else if (c == ')') { depth--; if (depth == 0) break; }
                sb.append(c);
            }
            return unescapeLiteral(sb.toString());
        }
        return null;
    }

    private byte[] decryptStream(PdfObj o, byte[] data) {
        if (encKey == null || o.num == encObjNum || data == null) return data;
        try {
            MessageDigest md5 = MessageDigest.getInstance("MD5");
            md5.update(encKey);
            md5.update((byte)(o.num & 0xFF));
            md5.update((byte)((o.num >>> 8) & 0xFF));
            md5.update((byte)((o.num >>> 16) & 0xFF));
            md5.update((byte)(o.gen & 0xFF));
            md5.update((byte)((o.gen >>> 8) & 0xFF));
            byte[] objKey = md5.digest();
            int klen = Math.min(16, encKey.length + 5);
            return rc4(objKey, klen, data);
        } catch (Exception e) {
            return data;
        }
    }

    private static byte[] rc4(byte[] key, int keyLen, byte[] data) {
        int[] S = new int[256];
        for (int i = 0; i < 256; i++) S[i] = i;
        int j = 0;
        for (int i = 0; i < 256; i++) {
            j = (j + S[i] + (key[i % keyLen] & 0xFF)) & 0xFF;
            int t = S[i]; S[i] = S[j]; S[j] = t;
        }
        byte[] out = new byte[data.length];
        int i = 0; j = 0;
        for (int k = 0; k < data.length; k++) {
            i = (i + 1) & 0xFF;
            j = (j + S[i]) & 0xFF;
            int t = S[i]; S[i] = S[j]; S[j] = t;
            out[k] = (byte)(data[k] ^ S[(S[i] + S[j]) & 0xFF]);
        }
        return out;
    }

    /* ------------------------------------------------------------------ 3. 解压流与解包 ObjStm */
    private byte[] getStream(PdfObj o) {
        if (o == null || o.rawStream == null) return null;
        if (o.decoded != null) return o.decoded;
        byte[] data = decryptStream(o, o.rawStream);
        if (o.dict.contains("/FlateDecode")) {
            data = inflate(data);
            int predictor = parseIntField(o.dict, "/Predictor", 1);
            if (predictor >= 10) {
                int cols = parseIntField(o.dict, "/Columns", 1);
                int colors = parseIntField(o.dict, "/Colors", 1);
                int bpc = parseIntField(o.dict, "/BitsPerComponent", 8);
                data = unapplyPngPredictor(data, cols, colors, bpc);
            }
        }
        o.decoded = data;
        return data;
    }

    private static byte[] inflate(byte[] in) {
        byte[] out = inflateWith(in, false);
        if (out != null && out.length > 0) return out;
        out = inflateWith(in, true);
        return out != null ? out : in;
    }

    private static byte[] inflateWith(byte[] in, boolean nowrap) {
        Inflater inf = new Inflater(nowrap);
        try {
            inf.setInput(in);
            ByteArrayOutputStream bos = new ByteArrayOutputStream(in.length * 2);
            byte[] buf = new byte[8192];
            while (!inf.finished()) {
                int n = inf.inflate(buf);
                if (n > 0) bos.write(buf, 0, n);
                else if (inf.needsInput() || inf.needsDictionary()) break;
                else break;
            }
            return bos.toByteArray();
        } catch (Exception e) {
            return null;
        } finally {
            inf.end();
        }
    }

    private static byte[] unapplyPngPredictor(byte[] data, int cols, int colors, int bpc) {
        int bpp = Math.max(1, (colors * bpc + 7) / 8);
        int rowBytes = Math.max(1, (cols * colors * bpc + 7) / 8);
        int stride = rowBytes + 1;
        if (data.length < stride) return data;
        ByteArrayOutputStream out = new ByteArrayOutputStream(data.length);
        byte[] prev = new byte[rowBytes];
        byte[] cur = new byte[rowBytes];
        for (int pos = 0; pos + stride <= data.length; pos += stride) {
            int f = data[pos] & 0xFF;
            for (int i = 0; i < rowBytes; i++) {
                int raw = data[pos + 1 + i] & 0xFF;
                int left = i >= bpp ? (cur[i - bpp] & 0xFF) : 0;
                int up = prev[i] & 0xFF;
                int ul = i >= bpp ? (prev[i - bpp] & 0xFF) : 0;
                int val;
                if (f == 1) val = (raw + left) & 0xFF;
                else if (f == 2) val = (raw + up) & 0xFF;
                else if (f == 3) val = (raw + ((left + up) >>> 1)) & 0xFF;
                else if (f == 4) val = (raw + paeth(left, up, ul)) & 0xFF;
                else val = raw;
                cur[i] = (byte)val;
            }
            out.write(cur, 0, rowBytes);
            System.arraycopy(cur, 0, prev, 0, rowBytes);
        }
        return out.toByteArray();
    }

    private static int paeth(int a, int b, int c) {
        int p = a + b - c;
        int pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
    }

    private void unpackObjectStreams() {
        List<PdfObj> list = new ArrayList<PdfObj>(objs.values());
        for (PdfObj o : list) {
            if (!o.dict.contains("/ObjStm") || o.rawStream == null) continue;
            int n = parseIntField(o.dict, "/N", 0);
            int first = parseIntField(o.dict, "/First", 0);
            byte[] data = getStream(o);
            if (data == null || n <= 0 || first <= 0 || first >= data.length) continue;
            String header = new String(data, 0, first, LATIN1).trim();
            String[] toks = header.split("\\s+");
            if (toks.length < n * 2) continue;
            int[] nums = new int[n], offs = new int[n];
            for (int i = 0; i < n; i++) {
                nums[i] = Integer.parseInt(toks[i * 2]);
                offs[i] = first + Integer.parseInt(toks[i * 2 + 1]);
            }
            for (int i = 0; i < n; i++) {
                int s = offs[i];
                int e = (i + 1 < n) ? offs[i + 1] : data.length;
                if (s >= first && e > s && e <= data.length && !objs.containsKey(nums[i])) {
                    String body = new String(data, s, e - s, LATIN1).trim();
                    objs.put(nums[i], new PdfObj(nums[i], 0, body, null));
                }
            }
        }
    }

    /* ------------------------------------------------------------------ 4. 解析 ToUnicode CMap */
    private void parseAllToUnicodeCMaps() {
        for (PdfObj o : objs.values()) {
            Matcher m = Pattern.compile("/ToUnicode\\s+(\\d+)\\s+\\d+\\s+R").matcher(o.dict);
            if (m.find()) {
                int cmapRef = Integer.parseInt(m.group(1));
                PdfObj co = objs.get(cmapRef);
                byte[] st = getStream(co);
                if (st != null) {
                    CMap cm = parseCMap(new String(st, LATIN1));
                    fontCMaps.put(o.num, cm);
                    mergeCMap(fallbackCMap, cm);
                }
            }
        }
    }

    private static void mergeCMap(CMap dst, CMap src) {
        for (Map.Entry<Integer, String> e : src.map.entrySet()) {
            if (!dst.map.containsKey(e.getKey())) dst.map.put(e.getKey(), e.getValue());
        }
        if (src.has1Byte) dst.has1Byte = true;
        if (src.has2Byte) dst.has2Byte = true;
    }

    private static CMap parseCMap(String s) {
        CMap cm = new CMap();
        // codespacerange 可判断单/双字节
        Matcher cs = Pattern.compile("begincodespacerange([\\s\\S]*?)endcodespacerange").matcher(s);
        while (cs.find()) {
            Matcher r = Pattern.compile("<([0-9A-Fa-f]+)>\\s*<([0-9A-Fa-f]+)>").matcher(cs.group(1));
            while (r.find()) {
                int blen = r.group(1).length() / 2;
                if (blen == 1) cm.has1Byte = true;
                else if (blen == 2) cm.has2Byte = true;
            }
        }
        // beginbfchar
        Matcher bc = Pattern.compile("beginbfchar([\\s\\S]*?)endbfchar").matcher(s);
        while (bc.find()) {
            Matcher pair = Pattern.compile("<([0-9A-Fa-f]+)>\\s*<([0-9A-Fa-f]+)>").matcher(bc.group(1));
            while (pair.find()) {
                String srcHex = pair.group(1), dstHex = pair.group(2);
                int code = Integer.parseInt(srcHex, 16);
                if (srcHex.length() <= 2) cm.has1Byte = true; else cm.has2Byte = true;
                cm.map.put(code, decodeUtf16Hex(dstHex));
            }
        }
        // beginbfrange
        Matcher br = Pattern.compile("beginbfrange([\\s\\S]*?)endbfrange").matcher(s);
        while (br.find()) {
            String block = br.group(1);
            Matcher rng = Pattern.compile("<([0-9A-Fa-f]+)>\\s*<([0-9A-Fa-f]+)>\\s*(?:<([0-9A-Fa-f]+)>|\\[([\\s\\S]*?)\\])").matcher(block);
            while (rng.find()) {
                String sHex = rng.group(1), eHex = rng.group(2);
                int start = Integer.parseInt(sHex, 16), end = Integer.parseInt(eHex, 16);
                if (sHex.length() <= 2) cm.has1Byte = true; else cm.has2Byte = true;
                if (end - start > 65536) continue;
                if (rng.group(3) != null) {
                    byte[] dst = hexToBytes(rng.group(3));
                    for (int c = start; c <= end; c++) {
                        cm.map.put(c, new String(dst, UTF16BE));
                        incrementBigEndian(dst);
                    }
                } else if (rng.group(4) != null) {
                    Matcher arr = Pattern.compile("<([0-9A-Fa-f]+)>").matcher(rng.group(4));
                    int c = start;
                    while (arr.find() && c <= end) {
                        cm.map.put(c++, decodeUtf16Hex(arr.group(1)));
                    }
                }
            }
        }
        cm.codeLen = (cm.has2Byte || !cm.has1Byte) ? 2 : 1;
        return cm;
    }

    private static void incrementBigEndian(byte[] b) {
        for (int i = b.length - 1; i >= 0; i--) {
            int v = (b[i] & 0xFF) + 1;
            b[i] = (byte)(v & 0xFF);
            if (v <= 0xFF) break;
        }
    }

    private static String decodeUtf16Hex(String hex) {
        byte[] b = hexToBytes(hex);
        if (b.length == 1) return new String(new char[]{(char)(b[0] & 0xFF)});
        return new String(b, UTF16BE);
    }

    /* ------------------------------------------------------------------ 5. 页面树与资源解析 */
    private List<Integer> findPageObjectNumbers() {
        List<Integer> res = new ArrayList<Integer>();
        int rootNum = -1;
        Matcher rm = Pattern.compile("/Root\\s+(\\d+)\\s+\\d+\\s+R").matcher(pdfStr);
        while (rm.find()) rootNum = Integer.parseInt(rm.group(1));
        PdfObj root = objs.get(rootNum);
        if (root == null) return res;
        int pagesNum = parseRef(root.dict, "/Pages");
        if (pagesNum < 0) return res;
        collectPages(pagesNum, res, new HashSet<Integer>());
        return res;
    }

    private void collectPages(int objNum, List<Integer> out, Set<Integer> seen) {
        if (!seen.add(objNum)) return;
        PdfObj o = objs.get(objNum);
        if (o == null) return;
        if (isPageDict(o.dict)) { out.add(objNum); return; }
        Matcher km = Pattern.compile("/Kids\\s*\\[([\\s\\S]*?)\\]").matcher(o.dict);
        if (km.find()) {
            Matcher ref = Pattern.compile("(\\d+)\\s+\\d+\\s+R").matcher(km.group(1));
            while (ref.find()) collectPages(Integer.parseInt(ref.group(1)), out, seen);
        }
    }

    private static boolean isPageDict(String dict) {
        return Pattern.compile("/Type\\s*/Page\\b").matcher(dict).find() && !dict.contains("/Pages");
    }

    private Map<String, Integer> resolveFonts(PdfObj node, Set<Integer> seen) {
        Map<String, Integer> map = new HashMap<String, Integer>();
        if (node == null || !seen.add(node.num)) return map;
        // 先继承父节点资源
        int parentRef = parseRef(node.dict, "/Parent");
        if (parentRef > 0) map.putAll(resolveFonts(objs.get(parentRef), seen));
        String resDict = extractResourcesDict(node.dict);
        if (resDict != null) {
            String fontDict = extractSubDict(resDict, "/Font");
            if (fontDict != null) {
                Matcher fm = Pattern.compile("/([A-Za-z0-9_+.-]+)\\s+(\\d+)\\s+\\d+\\s+R").matcher(fontDict);
                while (fm.find()) map.put(fm.group(1), Integer.parseInt(fm.group(2)));
            }
        }
        return map;
    }

    private Map<String, Integer> resolveXObjects(PdfObj node, Set<Integer> seen) {
        Map<String, Integer> map = new HashMap<String, Integer>();
        if (node == null || !seen.add(node.num)) return map;
        String resDict = extractResourcesDict(node.dict);
        if (resDict != null) {
            String xDict = extractSubDict(resDict, "/XObject");
            if (xDict != null) {
                Matcher xm = Pattern.compile("/([A-Za-z0-9_+.-]+)\\s+(\\d+)\\s+\\d+\\s+R").matcher(xDict);
                while (xm.find()) map.put(xm.group(1), Integer.parseInt(xm.group(2)));
            }
        }
        return map;
    }

    private String extractResourcesDict(String dict) {
        int ref = parseRef(dict, "/Resources");
        if (ref > 0 && objs.get(ref) != null) return objs.get(ref).dict;
        return extractSubDict(dict, "/Resources");
    }

    private String extractSubDict(String dict, String key) {
        int idx = dict.indexOf(key);
        if (idx < 0) return null;
        int i = idx + key.length();
        while (i < dict.length() && Character.isWhitespace(dict.charAt(i))) i++;
        if (i >= dict.length()) return null;
        if (dict.startsWith("<<", i)) {
            int depth = 0, start = i;
            while (i + 1 < dict.length()) {
                if (dict.charAt(i) == '<' && dict.charAt(i + 1) == '<') { depth++; i += 2; continue; }
                if (dict.charAt(i) == '>' && dict.charAt(i + 1) == '>') { depth--; i += 2; if (depth == 0) return dict.substring(start, i); continue; }
                i++;
            }
            return dict.substring(start);
        }
        Matcher rm = Pattern.compile("^(\\d+)\\s+\\d+\\s+R").matcher(dict.substring(i));
        if (rm.find()) {
            PdfObj o = objs.get(Integer.parseInt(rm.group(1)));
            return o != null ? o.dict : null;
        }
        return null;
    }

    private List<byte[]> collectPageStreams(PdfObj page) {
        List<byte[]> list = new ArrayList<byte[]>();
        int singleRef = parseRef(page.dict, "/Contents");
        if (singleRef > 0) {
            byte[] s = getStream(objs.get(singleRef));
            if (s != null) list.add(s);
            return list;
        }
        Matcher am = Pattern.compile("/Contents\\s*\\[([\\s\\S]*?)\\]").matcher(page.dict);
        if (am.find()) {
            Matcher ref = Pattern.compile("(\\d+)\\s+\\d+\\s+R").matcher(am.group(1));
            while (ref.find()) {
                byte[] s = getStream(objs.get(Integer.parseInt(ref.group(1))));
                if (s != null) list.add(s);
            }
        }
        return list;
    }

    /* ------------------------------------------------------------------ 6. 解析页面内容流 */
    private static final class Tok {
        final int kind; // 0=op, 1=num, 2=name, 3=str, 4=hex, 5=arr
        final String str;
        final byte[] bytes;
        final List<Tok> arr;
        Tok(int kind, String str, byte[] bytes, List<Tok> arr) { this.kind = kind; this.str = str; this.bytes = bytes; this.arr = arr; }
        float asFloat() { try { return Float.parseFloat(str); } catch (Exception e) { return 0f; } }
    }

    private void parseContentStream(byte[] stream, Map<String, Integer> fontMap, Map<String, Integer> xobjMap, List<Frag> frags, int[] seq, int depth) {
        if (depth > 4) return;
        List<Tok> toks = tokenize(stream);
        List<Tok> ops = new ArrayList<Tok>();

        // 图形状态栈（CTM: a b c d e f）
        List<float[]> ctmStack = new ArrayList<float[]>();
        float[] ctm = new float[]{1, 0, 0, 1, 0, 0};
        float[] tm = new float[]{1, 0, 0, 1, 0, 0};
        float[] tlm = new float[]{1, 0, 0, 1, 0, 0};
        float leading = 0f;
        float fontSize = 10f;
        int curFontObj = -1;

        for (Tok t : toks) {
            if (t.kind != 0) { ops.add(t); continue; }
            String op = t.str;
            if ("q".equals(op)) {
                ctmStack.add(ctm.clone());
            } else if ("Q".equals(op)) {
                if (!ctmStack.isEmpty()) ctm = ctmStack.remove(ctmStack.size() - 1);
            } else if ("cm".equals(op) && ops.size() >= 6) {
                int b = ops.size() - 6;
                float[] m = new float[]{ops.get(b).asFloat(), ops.get(b+1).asFloat(), ops.get(b+2).asFloat(), ops.get(b+3).asFloat(), ops.get(b+4).asFloat(), ops.get(b+5).asFloat()};
                ctm = mulMat(m, ctm);
            } else if ("BT".equals(op)) {
                tm = new float[]{1, 0, 0, 1, 0, 0};
                tlm = new float[]{1, 0, 0, 1, 0, 0};
            } else if ("Tm".equals(op) && ops.size() >= 6) {
                int b = ops.size() - 6;
                tm = new float[]{ops.get(b).asFloat(), ops.get(b+1).asFloat(), ops.get(b+2).asFloat(), ops.get(b+3).asFloat(), ops.get(b+4).asFloat(), ops.get(b+5).asFloat()};
                tlm = tm.clone();
            } else if (("Td".equals(op) || "TD".equals(op)) && ops.size() >= 2) {
                float tx = ops.get(ops.size() - 2).asFloat();
                float ty = ops.get(ops.size() - 1).asFloat();
                if ("TD".equals(op)) leading = -ty;
                tlm = mulMat(new float[]{1, 0, 0, 1, tx, ty}, tlm);
                tm = tlm.clone();
            } else if ("TL".equals(op) && !ops.isEmpty()) {
                leading = ops.get(ops.size() - 1).asFloat();
            } else if ("T*".equals(op)) {
                tlm = mulMat(new float[]{1, 0, 0, 1, 0, -leading}, tlm);
                tm = tlm.clone();
            } else if ("Tf".equals(op) && ops.size() >= 2) {
                Tok fn = ops.get(ops.size() - 2);
                float sz = Math.abs(ops.get(ops.size() - 1).asFloat());
                if (sz > 0.1f) fontSize = sz;
                if (fn.kind == 2 && fontMap.containsKey(fn.str)) curFontObj = fontMap.get(fn.str);
                else curFontObj = -1;
            } else if ("Tj".equals(op) && !ops.isEmpty()) {
                emitText(ops.get(ops.size() - 1), curFontObj, fontSize, ctm, tm, frags, seq);
            } else if ("'".equals(op) && !ops.isEmpty()) {
                tlm = mulMat(new float[]{1, 0, 0, 1, 0, -leading}, tlm);
                tm = tlm.clone();
                emitText(ops.get(ops.size() - 1), curFontObj, fontSize, ctm, tm, frags, seq);
            } else if ("\"".equals(op) && ops.size() >= 3) {
                tlm = mulMat(new float[]{1, 0, 0, 1, 0, -leading}, tlm);
                tm = tlm.clone();
                emitText(ops.get(ops.size() - 1), curFontObj, fontSize, ctm, tm, frags, seq);
            } else if ("TJ".equals(op) && !ops.isEmpty()) {
                Tok arr = ops.get(ops.size() - 1);
                if (arr.kind == 5 && arr.arr != null) {
                    StringBuilder sb = new StringBuilder();
                    for (Tok item : arr.arr) {
                        if (item.kind == 3 || item.kind == 4) sb.append(decodeTextToken(item, curFontObj));
                        else if (item.kind == 1 && item.asFloat() < -260f) sb.append(' ');
                    }
                    addFrag(sb.toString(), fontSize, ctm, tm, frags, seq);
                }
            } else if ("Do".equals(op) && !ops.isEmpty()) {
                Tok xn = ops.get(ops.size() - 1);
                if (xn.kind == 2 && xobjMap.containsKey(xn.str)) {
                    PdfObj xo = objs.get(xobjMap.get(xn.str));
                    if (xo != null && xo.dict.contains("/Form")) {
                        byte[] xs = getStream(xo);
                        if (xs != null) {
                            Map<String, Integer> xf = new HashMap<String, Integer>(fontMap);
                            xf.putAll(resolveFonts(xo, new HashSet<Integer>()));
                            Map<String, Integer> xx = new HashMap<String, Integer>(xobjMap);
                            xx.putAll(resolveXObjects(xo, new HashSet<Integer>()));
                            parseContentStream(xs, xf, xx, frags, seq, depth + 1);
                        }
                    }
                }
            }
            ops.clear();
        }
    }

    private void emitText(Tok tok, int fontObjNum, float fontSize, float[] ctm, float[] tm, List<Frag> frags, int[] seq) {
        if (tok.kind == 3 || tok.kind == 4) {
            addFrag(decodeTextToken(tok, fontObjNum), fontSize, ctm, tm, frags, seq);
        }
    }

    private void addFrag(String text, float fontSize, float[] ctm, float[] tm, List<Frag> frags, int[] seq) {
        if (text == null || text.isEmpty()) return;
        float[] m = mulMat(tm, ctm);
        float scale = (float)Math.hypot(m[0], m[1]);
        float effFs = Math.max(4f, Math.min(72f, fontSize * (scale > 0.01f ? scale : 1f)));
        frags.add(new Frag(m[4], m[5], effFs, text, seq[0]++));
    }

    private String decodeTextToken(Tok tok, int fontObjNum) {
        byte[] b = tok.bytes;
        if (b == null || b.length == 0) return "";
        CMap cm = fontObjNum > 0 ? fontCMaps.get(fontObjNum) : null;
        if (cm != null && !cm.map.isEmpty()) {
            return decodeWithCMap(b, cm);
        }
        // 检查字体是否直接声明了中文编码（无 ToUnicode 的情况）
        PdfObj fo = fontObjNum > 0 ? objs.get(fontObjNum) : null;
        if (fo != null) {
            if (fo.dict.contains("UniGB-UCS2") || fo.dict.contains("UTF16")) {
                return new String(b, UTF16BE);
            }
            if (fo.dict.contains("GBK-EUC") || fo.dict.contains("GB-EUC")) {
                return new String(b, GBK);
            }
        }
        // 如果是 hex 串且全局有 ToUnicode fallback 且长度偶数
        if (tok.kind == 4 && !fallbackCMap.map.isEmpty() && (b.length % 2 == 0)) {
            String s = decodeWithCMap(b, fallbackCMap);
            if (!s.isEmpty()) return s;
        }
        if (b.length >= 2 && (b[0] & 0xFF) == 0xFE && (b[1] & 0xFF) == 0xFF) {
            return new String(b, 2, b.length - 2, UTF16BE);
        }
        return new String(b, LATIN1);
    }

    private static String decodeWithCMap(byte[] b, CMap cm) {
        StringBuilder sb = new StringBuilder();
        int i = 0;
        while (i < b.length) {
            if (cm.codeLen == 2 && i + 1 < b.length) {
                int code2 = ((b[i] & 0xFF) << 8) | (b[i + 1] & 0xFF);
                String mapped = cm.map.get(code2);
                if (mapped != null) { sb.append(mapped); i += 2; continue; }
                if (cm.has1Byte) {
                    String m1 = cm.map.get(b[i] & 0xFF);
                    if (m1 != null) { sb.append(m1); i++; continue; }
                }
                if (code2 >= 0x20 && code2 <= 0x7E) sb.append((char)code2);
                i += 2;
            } else {
                int code1 = b[i] & 0xFF;
                String mapped = cm.map.get(code1);
                if (mapped != null) sb.append(mapped);
                else if (code1 >= 0x20 && code1 <= 0x7E) sb.append((char)code1);
                i++;
            }
        }
        return sb.toString();
    }

    /* ------------------------------------------------------------------ 7. 行列重建 */
    private static String reconstructPage(List<Frag> frags) {
        if (frags.isEmpty()) return "";
        // 先按 Y 从高到低、再按 X 从左到右
        Collections.sort(frags, new Comparator<Frag>() {
            @Override
            public int compare(Frag a, Frag b) {
                if (Math.abs(a.y - b.y) > 2.5f) return Float.compare(b.y, a.y);
                if (Math.abs(a.x - b.x) > 0.5f) return Float.compare(a.x, b.x);
                return Integer.compare(a.seq, b.seq);
            }
        });
        List<List<Frag>> lines = new ArrayList<List<Frag>>();
        for (Frag f : frags) {
            if (lines.isEmpty() || Math.abs(lines.get(lines.size() - 1).get(0).y - f.y) > 2.8f) {
                List<Frag> row = new ArrayList<Frag>();
                row.add(f);
                lines.add(row);
            } else {
                lines.get(lines.size() - 1).add(f);
            }
        }
        StringBuilder sb = new StringBuilder();
        for (List<Frag> row : lines) {
            Collections.sort(row, new Comparator<Frag>() {
                @Override
                public int compare(Frag a, Frag b) {
                    int c = Float.compare(a.x, b.x);
                    return c != 0 ? c : Integer.compare(a.seq, b.seq);
                }
            });
            StringBuilder line = new StringBuilder();
            Frag prev = null;
            float prevEnd = 0f;
            for (Frag f : row) {
                if (prev != null) {
                    float gap = f.x - prevEnd;
                    if (gap > Math.max(3.5f, f.fs * 0.45f) && line.length() > 0 && line.charAt(line.length() - 1) != ' ' && !f.text.startsWith(" ")) {
                        line.append(' ');
                    }
                }
                line.append(f.text);
                prev = f;
                prevEnd = Math.max(prevEnd, f.x + f.estWidth());
            }
            String s = line.toString().trim();
            if (!s.isEmpty()) sb.append(s).append('\n');
        }
        return sb.toString();
    }

    /* ------------------------------------------------------------------ 内容流词法分析 */
    private static List<Tok> tokenize(byte[] s) {
        List<Tok> out = new ArrayList<Tok>();
        int[] idx = new int[]{0};
        while (idx[0] < s.length) {
            Tok t = nextTok(s, idx);
            if (t != null) out.add(t);
        }
        return out;
    }

    private static Tok nextTok(byte[] s, int[] idx) {
        int n = s.length;
        while (idx[0] < n) {
            int c = s[idx[0]] & 0xFF;
            if (c == '%') {
                while (idx[0] < n && s[idx[0]] != '\n' && s[idx[0]] != '\r') idx[0]++;
                continue;
            }
            if (c <= 0x20) { idx[0]++; continue; }
            break;
        }
        if (idx[0] >= n) return null;
        int c = s[idx[0]] & 0xFF;
        if (c == '(') {
            idx[0]++;
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            int depth = 1;
            while (idx[0] < n && depth > 0) {
                int b = s[idx[0]++] & 0xFF;
                if (b == '\\' && idx[0] < n) {
                    int nx = s[idx[0]++] & 0xFF;
                    if (nx == 'n') bos.write('\n');
                    else if (nx == 'r') bos.write('\r');
                    else if (nx == 't') bos.write('\t');
                    else if (nx == 'b') bos.write('\b');
                    else if (nx == 'f') bos.write('\f');
                    else if (nx == '\r') { if (idx[0] < n && s[idx[0]] == '\n') idx[0]++; }
                    else if (nx == '\n') { /* line continuation */ }
                    else if (nx >= '0' && nx <= '7') {
                        int val = nx - '0';
                        for (int k = 0; k < 2 && idx[0] < n; k++) {
                            int o = s[idx[0]] & 0xFF;
                            if (o >= '0' && o <= '7') { val = (val << 3) + (o - '0'); idx[0]++; } else break;
                        }
                        bos.write(val & 0xFF);
                    } else bos.write(nx);
                } else if (b == '(') { depth++; bos.write('('); }
                else if (b == ')') { depth--; if (depth > 0) bos.write(')'); }
                else bos.write(b);
            }
            return new Tok(3, null, bos.toByteArray(), null);
        }
        if (c == '<') {
            if (idx[0] + 1 < n && s[idx[0] + 1] == '<') {
                // 跳过内联字典 << ... >>
                int depth = 0;
                while (idx[0] + 1 < n) {
                    if (s[idx[0]] == '<' && s[idx[0] + 1] == '<') { depth++; idx[0] += 2; continue; }
                    if (s[idx[0]] == '>' && s[idx[0] + 1] == '>') { depth--; idx[0] += 2; if (depth == 0) break; continue; }
                    idx[0]++;
                }
                return null;
            }
            idx[0]++;
            StringBuilder hex = new StringBuilder();
            while (idx[0] < n && s[idx[0]] != '>') {
                char hc = (char)(s[idx[0]++] & 0xFF);
                if (!Character.isWhitespace(hc)) hex.append(hc);
            }
            if (idx[0] < n && s[idx[0]] == '>') idx[0]++;
            return new Tok(4, null, hexToBytes(hex.toString()), null);
        }
        if (c == '[') {
            idx[0]++;
            List<Tok> arr = new ArrayList<Tok>();
            while (idx[0] < n) {
                while (idx[0] < n && (s[idx[0]] & 0xFF) <= 0x20) idx[0]++;
                if (idx[0] >= n) break;
                if (s[idx[0]] == ']') { idx[0]++; break; }
                Tok el = nextTok(s, idx);
                if (el != null) arr.add(el);
            }
            return new Tok(5, null, null, arr);
        }
        if (c == ']') { idx[0]++; return null; }
        if (c == '/') {
            idx[0]++;
            StringBuilder nm = new StringBuilder();
            while (idx[0] < n && !isDelim(s[idx[0]] & 0xFF)) nm.append((char)(s[idx[0]++] & 0xFF));
            return new Tok(2, nm.toString(), null, null);
        }
        // 数字或操作符
        StringBuilder w = new StringBuilder();
        while (idx[0] < n && !isDelim(s[idx[0]] & 0xFF)) w.append((char)(s[idx[0]++] & 0xFF));
        String ws = w.toString();
        if (isNumber(ws)) return new Tok(1, ws, null, null);
        return new Tok(0, ws, null, null);
    }

    private static boolean isDelim(int c) {
        return c <= 0x20 || c == '(' || c == ')' || c == '<' || c == '>' || c == '[' || c == ']' || c == '{' || c == '}' || c == '/' || c == '%';
    }

    private static boolean isNumber(String s) {
        if (s.isEmpty()) return false;
        int i = 0;
        if (s.charAt(0) == '+' || s.charAt(0) == '-') i++;
        boolean digit = false, dot = false;
        for (; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= '0' && c <= '9') digit = true;
            else if (c == '.' && !dot) dot = true;
            else return false;
        }
        return digit;
    }

    private static float[] mulMat(float[] m1, float[] m2) {
        return new float[]{
            m1[0]*m2[0] + m1[1]*m2[2],
            m1[0]*m2[1] + m1[1]*m2[3],
            m1[2]*m2[0] + m1[3]*m2[2],
            m1[2]*m2[1] + m1[3]*m2[3],
            m1[4]*m2[0] + m1[5]*m2[2] + m2[4],
            m1[4]*m2[1] + m1[5]*m2[3] + m2[5]
        };
    }

    /* ------------------------------------------------------------------ 辅助方法 */
    private static int parseIntField(String dict, String key, int def) {
        Matcher m = Pattern.compile(Pattern.quote(key) + "\\s+(-?\\d+)").matcher(dict);
        return m.find() ? Integer.parseInt(m.group(1)) : def;
    }

    private static int parseRef(String dict, String key) {
        Matcher m = Pattern.compile(Pattern.quote(key) + "\\s+(\\d+)\\s+\\d+\\s+R").matcher(dict);
        return m.find() ? Integer.parseInt(m.group(1)) : -1;
    }

    private static byte[] hexToBytes(String hex) {
        String h = hex.replaceAll("\\s+", "");
        if ((h.length() & 1) == 1) h = h + "0";
        byte[] b = new byte[h.length() / 2];
        for (int i = 0; i < b.length; i++) {
            b[i] = (byte)Integer.parseInt(h.substring(i * 2, i * 2 + 2), 16);
        }
        return b;
    }

    private static byte[] unescapeLiteral(String s) {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\' && i + 1 < s.length()) {
                char nx = s.charAt(++i);
                if (nx == 'n') bos.write('\n');
                else if (nx == 'r') bos.write('\r');
                else if (nx == 't') bos.write('\t');
                else if (nx == 'b') bos.write('\b');
                else if (nx == 'f') bos.write('\f');
                else if (nx >= '0' && nx <= '7') {
                    int val = nx - '0';
                    for (int k = 0; k < 2 && i + 1 < s.length(); k++) {
                        char o = s.charAt(i + 1);
                        if (o >= '0' && o <= '7') { val = (val << 3) + (o - '0'); i++; } else break;
                    }
                    bos.write(val & 0xFF);
                } else bos.write(nx & 0xFF);
            } else bos.write(c & 0xFF);
        }
        return bos.toByteArray();
    }
}
