import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/contact.dart';
import '../services/auth_service.dart';
import '../state/call_controller.dart';
import '../widgets/language_card.dart';
import 'call_setup_sheet.dart';
import 'change_phone_screen.dart';
import 'invite_screen.dart';
import 'plan_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: IndexedStack(
          index: _tab,
          children: const [
            _ContactsTab(),
            _KeypadTab(),
            _LanguagesTab(),
            _AccountTab(),
          ],
        ),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.people_alt_outlined), selectedIcon: Icon(Icons.people_alt), label: 'Contacts'),
          NavigationDestination(icon: Icon(Icons.dialpad), label: 'Keypad'),
          NavigationDestination(icon: Icon(Icons.translate), label: 'Languages'),
          NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: 'Account'),
        ],
      ),
    );
  }
}

class _ContactsTab extends StatelessWidget {
  const _ContactsTab();

  @override
  Widget build(BuildContext context) {
    final call = context.watch<CallController>();
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text('TranslateLanguage', style: Theme.of(context).textTheme.labelMedium?.copyWith(color: Colors.white54, letterSpacing: 1.3)),
              ),
              const _SignOutButton(compact: true),
            ],
          ),
          const Text('App-to-app translator', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text('You hear ${call.src.englishName}',
              style: const TextStyle(color: Colors.white70)),
          const SizedBox(height: 8),
          Text(
            call.signalingOk ? 'Online · server connected' : 'Connecting to server… keep the app open',
            style: TextStyle(
              color: call.signalingOk ? const Color(0xFF2EE6A6) : const Color(0xFFE6B62E),
              fontSize: 13,
            ),
          ),
          if (call.lastError != null) ...[
            const SizedBox(height: 6),
            Text(call.lastError!, style: const TextStyle(color: Color(0xFFE23B4A), fontSize: 13)),
          ],
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const InviteScreen())),
              icon: const Icon(Icons.person_add_alt),
              label: const Text('Invite someone'),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            onChanged: call.setSearch,
            decoration: InputDecoration(
              hintText: 'Search contacts',
              prefixIcon: const Icon(Icons.search),
              filled: true,
              fillColor: const Color(0xFF0E1C30),
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
            ),
          ),
          if (call.contactsLoading)
            const Padding(
              padding: EdgeInsets.all(16),
              child: LinearProgressIndicator(),
            ),
          const SizedBox(height: 8),
          Expanded(
            child: call.directory.isEmpty
                ? const Center(child: Text('No registered contacts yet.\nInvite someone to join with their phone number.', textAlign: TextAlign.center, style: TextStyle(color: Colors.white54)))
                : ListView.separated(
              itemCount: call.directory.length,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (context, i) {
                final c = call.directory[i];
                return _ContactTile(contact: c);
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _ContactTile extends StatelessWidget {
  const _ContactTile({required this.contact});
  final Contact contact;

  @override
  Widget build(BuildContext context) {
    final waiting = !contact.registered;
    return ListTile(
      onTap: waiting ? null : () => showCallSetupSheet(context, contact),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      tileColor: const Color(0xFF0E1C30),
      leading: CircleAvatar(
        backgroundColor: const Color(0xFF173154),
        child: Text(contact.initial),
      ),
      title: Text(contact.displayName, style: const TextStyle(fontWeight: FontWeight.w600)),
      subtitle: Text(waiting ? 'Invited · waiting to register' : (contact.phone ?? contact.userId)),
      trailing: waiting
          ? const Text('Invited', style: TextStyle(color: Colors.white54))
          : Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (contact.online)
                  const Padding(
                    padding: EdgeInsets.only(right: 8),
                    child: Icon(Icons.circle, size: 10, color: Color(0xFF2EE6A6)),
                  ),
                IconButton.filledTonal(
                  onPressed: () => showCallSetupSheet(context, contact),
                  icon: const Icon(Icons.call),
                ),
              ],
            ),
    );
  }
}

class _KeypadTab extends StatelessWidget {
  const _KeypadTab();

  static const keys = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
    ['*', '0', '#'],
  ];

  @override
  Widget build(BuildContext context) {
    final call = context.watch<CallController>();
    return Column(
      children: [
        const SizedBox(height: 32),
        Text(
          call.keypadBuffer.isEmpty ? 'Enter user id' : call.keypadBuffer,
          style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w600, letterSpacing: 1.4),
        ),
        const Spacer(),
        for (final row in keys)
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceEvenly,
            children: [
              for (final d in row)
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: InkWell(
                    customBorder: const CircleBorder(),
                    onTap: () => call.keypadDigit(d),
                    child: Ink(
                      width: 76,
                      height: 76,
                      decoration: const BoxDecoration(shape: BoxShape.circle, color: Color(0xFF173154)),
                      child: Center(child: Text(d, style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w600))),
                    ),
                  ),
                ),
            ],
          ),
        const SizedBox(height: 8),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceEvenly,
          children: [
            IconButton(onPressed: call.keypadBackspace, icon: const Icon(Icons.backspace_outlined)),
            FilledButton.icon(
              onPressed: call.connecting || call.keypadBuffer.isEmpty ? null : call.placeCall,
              icon: const Icon(Icons.call),
              label: const Text('Call'),
            ),
            const SizedBox(width: 48),
          ],
        ),
        const SizedBox(height: 24),
      ],
    );
  }
}

class _LanguagesTab extends StatelessWidget {
  const _LanguagesTab();

  @override
  Widget build(BuildContext context) {
    final call = context.watch<CallController>();
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('Preferred language', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          const Text(
            'This is the language you hear and read. Speak in any language — it is translated into the other person\'s language. You can change this at any time, including during a call.',
            style: TextStyle(color: Colors.white70),
          ),
          const SizedBox(height: 24),
          LanguageCard(
            label: 'PREFERRED LANGUAGE',
            language: call.src,
            onTap: () => _pick(context),
          ),
        ],
      ),
    );
  }

  void _pick(BuildContext context) {
    final call = context.read<CallController>();
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => LanguagePickerSheet(
        title: 'Preferred language',
        selected: call.src,
        onPick: call.setPreferred,
      ),
    );
  }
}

class _AccountTab extends StatelessWidget {
  const _AccountTab();

  @override
  Widget build(BuildContext context) {
    final call = context.watch<CallController>();
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('Account', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          Text(call.displayName, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600)),
          const SizedBox(height: 4),
          Text(call.phone.isEmpty ? 'No number saved' : call.phone, style: const TextStyle(color: Colors.white70)),
          const SizedBox(height: 24),
          SizedBox(
            width: double.infinity,
            height: 52,
            child: FilledButton.icon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PlanScreen())),
              icon: const Icon(Icons.workspace_premium),
              label: const Text('Plan and usage'),
            ),
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            height: 52,
            child: OutlinedButton.icon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ChangePhoneScreen())),
              icon: const Icon(Icons.sms_outlined),
              label: const Text('Change mobile number'),
            ),
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            height: 52,
            child: OutlinedButton.icon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const InviteScreen())),
              icon: const Icon(Icons.person_add_alt),
              label: const Text('Invite someone'),
            ),
          ),
          const SizedBox(height: 12),
          const _SignOutButton(),
        ],
      ),
    );
  }
}

class _SignOutButton extends StatelessWidget {
  const _SignOutButton({this.compact = false});

  /// Compact fits a header row; the full-width version sits with the other account actions.
  final bool compact;

  Future<void> _signOut(BuildContext context) async {
    final auth = context.read<AuthService>();
    final account = context.read<CallController>();
    await auth.signOut();
    await account.signOut();
  }

  @override
  Widget build(BuildContext context) {
    const red = Color(0xFFE23B4A);
    final style = OutlinedButton.styleFrom(
      foregroundColor: red,
      side: const BorderSide(color: red),
    );
    final button = OutlinedButton.icon(
      style: style,
      onPressed: () => _signOut(context),
      icon: const Icon(Icons.logout),
      label: const Text('Sign out'),
    );
    if (compact) return button;
    return SizedBox(width: double.infinity, height: 52, child: button);
  }
}
