// Validates e-invoice XML against the official artefacts (#1359).
//
// Peppol BIS Billing 3.0: UBL 2.1 XSD + CEN EN16931 UBL schematron
// (ConnectingEurope) + PEPPOL-EN16931-UBL schematron (OpenPEPPOL).
// OIOUBL 2.1: UBL 2.1 XSD + the OIOUBL schematron stylesheets from
// Erhvervsstyrelsen (git.erst.dk/openebusiness/common).
//
// Run through scripts/einvoice/validate.sh, which downloads and pins the
// artefacts first. Usage (single-file source launcher, Java 17+):
//   java -cp <saxon jars> EInvoiceValidator.java <validators-dir> <peppol|oioubl> <file.xml>...
// Prints one JSON object per file and exits 1 when any file has errors.

import java.io.File;
import java.io.StringReader;
import java.io.StringWriter;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import javax.xml.XMLConstants;
import javax.xml.transform.stream.StreamSource;
import javax.xml.validation.Schema;
import javax.xml.validation.SchemaFactory;
import net.sf.saxon.s9api.DocumentBuilder;
import net.sf.saxon.s9api.Processor;
import net.sf.saxon.s9api.QName;
import net.sf.saxon.s9api.Serializer;
import net.sf.saxon.s9api.XPathCompiler;
import net.sf.saxon.s9api.XdmItem;
import net.sf.saxon.s9api.XdmNode;
import net.sf.saxon.s9api.XdmDestination;
import net.sf.saxon.s9api.XsltCompiler;
import net.sf.saxon.s9api.XsltExecutable;
import net.sf.saxon.s9api.XsltTransformer;
import org.xml.sax.ErrorHandler;
import org.xml.sax.SAXParseException;

public class EInvoiceValidator {
  record Finding(String rule, String text, String location) {}

  static final Processor PROC = new Processor(false);

  public static void main(String[] args) throws Exception {
    if (args.length < 3) {
      System.err.println("usage: EInvoiceValidator <validators-dir> <peppol|oioubl> <file.xml>...");
      System.exit(2);
    }
    Path dir = Path.of(args[0]);
    String profile = args[1];
    if (!profile.equals("peppol") && !profile.equals("oioubl")) {
      System.err.println("profile must be peppol or oioubl");
      System.exit(2);
    }
    Path ublMain = dir.resolve("oioubl/Schemas/UBL_v2.1/maindoc");
    SchemaFactory sf = SchemaFactory.newInstance(XMLConstants.W3C_XML_SCHEMA_NS_URI);
    Schema invoiceXsd = sf.newSchema(ublMain.resolve("UBL-Invoice-2.1.xsd").toFile());
    Schema creditXsd = sf.newSchema(ublMain.resolve("UBL-CreditNote-2.1.xsd").toFile());

    XsltCompiler xc = PROC.newXsltCompiler();
    Map<String, List<XsltExecutable>> rules = new HashMap<>();
    if (profile.equals("peppol")) {
      XsltExecutable cen = xc.compile(new StreamSource(dir.resolve("en16931/xslt/EN16931-UBL-validation.xslt").toFile()));
      XsltExecutable peppol = compileSchematron(xc, dir.resolve("schxslt.jar"), dir.resolve("PEPPOL-EN16931-UBL.sch"));
      rules.put("Invoice", List.of(cen, peppol));
      rules.put("CreditNote", List.of(cen, peppol));
    } else {
      Path ss = dir.resolve("oioubl/Stylesheets");
      rules.put("Invoice", List.of(xc.compile(new StreamSource(ss.resolve("OIOUBL_Invoice_Schematron.xsl").toFile()))));
      rules.put("CreditNote", List.of(xc.compile(new StreamSource(ss.resolve("OIOUBL_CreditNote_Schematron.xsl").toFile()))));
    }

    boolean anyErrors = false;
    for (int i = 2; i < args.length; i++) {
      File file = new File(args[i]);
      List<Finding> errors = new ArrayList<>();
      List<Finding> warnings = new ArrayList<>();
      String xml = Files.readString(file.toPath());
      DocumentBuilder db = PROC.newDocumentBuilder();
      XdmNode doc = db.build(new StreamSource(new StringReader(xml), file.toURI().toString()));
      String root = rootName(doc);
      if (!rules.containsKey(root)) {
        errors.add(new Finding("ROOT", "Unsupported root element " + root, "/"));
      } else {
        xsd(root.equals("Invoice") ? invoiceXsd : creditXsd, xml, errors);
        // Schematron only makes sense on schema-valid input (both readmes say so).
        if (errors.isEmpty()) {
          for (XsltExecutable exe : rules.get(root)) {
            XdmNode report = run(exe, doc);
            if (profile.equals("peppol")) svrl(report, errors, warnings);
            else oioubl(report, errors, warnings);
          }
        }
      }
      anyErrors |= !errors.isEmpty();
      System.out.println(json(file.getPath(), profile, errors, warnings));
    }
    System.exit(anyErrors ? 1 : 0);
  }

  static XsltExecutable compileSchematron(XsltCompiler xc, Path schxsltJar, Path sch) throws Exception {
    String pipeline = "jar:" + schxsltJar.toUri() + "!/xslt/2.0/pipeline-for-svrl.xsl";
    XsltExecutable compiler = xc.compile(new StreamSource(pipeline));
    XsltTransformer t = compiler.load();
    t.setSource(new StreamSource(sch.toFile()));
    XdmDestination out = new XdmDestination();
    t.setDestination(out);
    t.transform();
    StringWriter w = new StringWriter();
    Serializer s = PROC.newSerializer(w);
    s.serializeNode(out.getXdmNode());
    return xc.compile(new StreamSource(new StringReader(w.toString()), sch.toUri().toString()));
  }

  static String rootName(XdmNode doc) throws Exception {
    XPathCompiler xp = PROC.newXPathCompiler();
    return xp.evaluateSingle("local-name(/*)", doc).getStringValue();
  }

  static void xsd(Schema schema, String xml, List<Finding> errors) {
    try {
      var v = schema.newValidator();
      v.setErrorHandler(new ErrorHandler() {
        public void warning(SAXParseException e) {}
        public void error(SAXParseException e) { add(e); }
        public void fatalError(SAXParseException e) { add(e); }
        void add(SAXParseException e) {
          errors.add(new Finding("XSD", e.getMessage(), "line " + e.getLineNumber()));
        }
      });
      v.validate(new StreamSource(new StringReader(xml)));
    } catch (Exception e) {
      if (errors.isEmpty()) errors.add(new Finding("XSD", e.getMessage(), "/"));
    }
  }

  static XdmNode run(XsltExecutable exe, XdmNode doc) throws Exception {
    XsltTransformer t = exe.load();
    t.setInitialContextNode(doc);
    XdmDestination out = new XdmDestination();
    t.setDestination(out);
    t.transform();
    return out.getXdmNode();
  }

  static void svrl(XdmNode report, List<Finding> errors, List<Finding> warnings) throws Exception {
    XPathCompiler xp = PROC.newXPathCompiler();
    xp.declareNamespace("svrl", "http://purl.oclc.org/dsdl/svrl");
    for (XdmItem item : xp.evaluate("//svrl:failed-assert | //svrl:successful-report", report)) {
      XdmNode n = (XdmNode) item;
      String flag = n.getAttributeValue(new QName("flag"));
      String id = n.getAttributeValue(new QName("id"));
      String text = xp.evaluateSingle("normalize-space(svrl:text)", n).getStringValue();
      Finding f = new Finding(id == null ? "" : id, text, n.getAttributeValue(new QName("location")));
      if ("warning".equals(flag) || "information".equals(flag)) warnings.add(f);
      else errors.add(f);
    }
  }

  static void oioubl(XdmNode report, List<Finding> errors, List<Finding> warnings) throws Exception {
    XPathCompiler xp = PROC.newXPathCompiler();
    for (XdmItem item : xp.evaluate("//Error", report)) {
      XdmNode n = (XdmNode) item;
      String text = xp.evaluateSingle("normalize-space(Description)", n).getStringValue();
      String loc = xp.evaluateSingle("normalize-space(Xpath)", n).getStringValue();
      String rule = text.startsWith("[") && text.indexOf(']') > 0 ? text.substring(1, text.indexOf(']')) : "";
      Finding f = new Finding(rule, text, loc);
      if (rule.startsWith("W-")) warnings.add(f);
      else errors.add(f);
    }
  }

  static String json(String file, String profile, List<Finding> errors, List<Finding> warnings) {
    StringBuilder b = new StringBuilder();
    b.append("{\"file\":").append(q(file)).append(",\"profile\":").append(q(profile));
    b.append(",\"valid\":").append(errors.isEmpty());
    b.append(",\"errors\":").append(list(errors)).append(",\"warnings\":").append(list(warnings)).append('}');
    return b.toString();
  }

  static String list(List<Finding> fs) {
    StringBuilder b = new StringBuilder("[");
    for (int i = 0; i < fs.size(); i++) {
      Finding f = fs.get(i);
      if (i > 0) b.append(',');
      b.append("{\"rule\":").append(q(f.rule())).append(",\"text\":").append(q(f.text()))
          .append(",\"location\":").append(q(f.location())).append('}');
    }
    return b.append(']').toString();
  }

  static String q(String s) {
    if (s == null) return "null";
    StringBuilder b = new StringBuilder("\"");
    for (char c : s.toCharArray()) {
      switch (c) {
        case '"' -> b.append("\\\"");
        case '\\' -> b.append("\\\\");
        case '\n' -> b.append("\\n");
        case '\r' -> b.append("\\r");
        case '\t' -> b.append("\\t");
        default -> {
          if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
          else b.append(c);
        }
      }
    }
    return b.append('"').toString();
  }
}
