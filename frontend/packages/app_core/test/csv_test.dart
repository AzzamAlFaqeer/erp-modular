import 'package:app_core/app_core.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('parses plain rows and CRLF', () {
    expect(parseCsv('a,b\r\n1,2\r\n'), [['a', 'b'], ['1', '2']]);
  });
  test('quotes: commas, doubled quotes, newlines, BOM, blank lines, empty cells', () {
    expect(parseCsv('\uFEFFname,note\n"Smith, J","say ""hi""\nbye"\n\n'), [['name', 'note'], ['Smith, J', 'say "hi"\nbye']]);
    expect(parseCsv('a,,c'), [['a', '', 'c']]);
  });
  test('encode escapes only when needed', () {
    expect(encodeCsv(['x'], [['a,b'], ['q"r'], [null], [5]]), 'x\n"a,b"\n"q""r"\n\n5');
  });
  test('round trip keeps awkward values', () {
    const header = ['name', 'notes'];
    final rows = [['Round, "Trip"', 'line1\nline2'], ['Arabic عربي', ''], ['x', ' spaced ']];
    final back = parseCsv(encodeCsv(header, rows));
    expect(back.first, header);
    expect(back.sublist(1), rows);
  });
  test('resourceToCsv uses field names and includes id', () {
    final res = ResourceMeta('contacts', '/crm/contacts', const Label('Contact', 'جهة'),
        [FieldMeta('name', 'string', const Label('Name', 'الاسم'), true, false, true, [], null),
         FieldMeta('kind', 'enum', const Label('Type', 'النوع'), true, false, true, [], null, 'lead')],
        [], [], false, false, true);
    final csv = resourceToCsv(res, [{'id': 1, 'name': 'A, B', 'kind': 'lead'}]);
    expect(csv, 'id,name,kind\n1,"A, B",lead');
    expect(res.fields[1].defaultValue, 'lead');
  });
}
