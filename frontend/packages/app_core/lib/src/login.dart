import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'i18n.dart';
import 'state.dart';
import 'theme.dart';
import 'widgets.dart';

class LoginPage extends ConsumerStatefulWidget {
  const LoginPage({super.key});
  @override
  ConsumerState<LoginPage> createState() => _LoginState();
}

class _LoginState extends ConsumerState<LoginPage> {
  final email = TextEditingController(text: 'admin@demo.local');
  final pass = TextEditingController(text: 'demo1234');
  bool busy = false;

  Future<void> _go() async {
    setState(() => busy = true);
    try {
      await ref.read(authProvider.notifier).login(email.text.trim(), pass.text);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 400),
          child: Card(
            child: Padding(
              padding: const EdgeInsets.all(28),
              child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(children: [
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(color: brand, borderRadius: BorderRadius.circular(12)),
                    child: const Icon(Icons.hub_outlined, color: Colors.white),
                  ),
                  const SizedBox(width: 12),
                  Text(tr(context, 'Modular ERP', 'نظام ERP المتكامل'), style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
                ]),
                const SizedBox(height: 8),
                Text(tr(context, 'Demo environment with sample data', 'بيئة تجريبية ببيانات وهمية'), style: Theme.of(context).textTheme.bodySmall),
                const SizedBox(height: 24),
                TextField(controller: email, decoration: InputDecoration(labelText: tr(context, 'Email', 'البريد الإلكتروني'))),
                const SizedBox(height: 12),
                TextField(controller: pass, obscureText: true, onSubmitted: (_) => _go(), decoration: InputDecoration(labelText: tr(context, 'Password', 'كلمة المرور'))),
                const SizedBox(height: 20),
                FilledButton(onPressed: busy ? null : _go, child: Text(tr(context, 'Sign in', 'تسجيل الدخول'))),
                const SizedBox(height: 12),
                Text(tr(context, 'Demo logins: admin@, sales@, warehouse@, accountant@, hr@ demo.local, password demo1234', 'حسابات تجريبية: admin@ و sales@ و warehouse@ و accountant@ و hr@ demo.local، كلمة المرور demo1234'),
                    style: Theme.of(context).textTheme.bodySmall),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
