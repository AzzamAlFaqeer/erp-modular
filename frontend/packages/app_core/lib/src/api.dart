import 'dart:convert';
import 'package:http/http.dart' as http;

class ApiError implements Exception {
  final int status;
  final String message;
  ApiError(this.status, this.message);
  @override
  String toString() => message;
}

/// The single place that talks HTTP. Features and screens go through this, never `http` directly.
class ApiClient {
  final String baseUrl;
  String? token;
  void Function()? onUnauthorized;
  ApiClient(this.baseUrl);

  Future<dynamic> _send(String method, String path, [Object? body]) async {
    final uri = Uri.parse('$baseUrl/api$path');
    final headers = {
      'content-type': 'application/json',
      if (token != null) 'authorization': 'Bearer $token',
    };
    final req = http.Request(method, uri)..headers.addAll(headers);
    if (body != null) req.body = jsonEncode(body);
    final res = await http.Response.fromStream(await req.send());
    final text = utf8.decode(res.bodyBytes);
    final data = text.isEmpty ? null : jsonDecode(text);
    if (res.statusCode == 401 && token != null) onUnauthorized?.call();
    if (res.statusCode >= 400) throw ApiError(res.statusCode, (data is Map ? data['error'] : null) ?? 'Error ${res.statusCode}');
    return data;
  }

  Future<dynamic> get(String path, [Map<String, String>? query]) =>
      _send('GET', query == null || query.isEmpty ? path : '$path?${Uri(queryParameters: query).query}');
  Future<dynamic> post(String path, [Object? body]) => _send('POST', path, body ?? {});
  Future<dynamic> put(String path, Object body) => _send('PUT', path, body);
  Future<dynamic> delete(String path) => _send('DELETE', path);
}
