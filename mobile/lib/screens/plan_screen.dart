import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../services/api_client.dart';

/// What a person has used today and this month, and a way to ask for the premium plan.
class PlanScreen extends StatefulWidget {
  const PlanScreen({super.key});

  @override
  State<PlanScreen> createState() => _PlanScreenState();
}

class _Usage {
  _Usage(Map<String, dynamic> json)
      : premium = json['plan'] == 'premium',
        dayUsed = (json['dayUsedMin'] as num).toDouble(),
        dayLimit = (json['dayLimitMin'] as num).toDouble(),
        monthUsed = (json['monthUsedMin'] as num).toDouble(),
        monthLimit = (json['monthLimitMin'] as num).toDouble(),
        requested = json['premiumRequested'] == true;

  final bool premium;
  final double dayUsed, dayLimit, monthUsed, monthLimit;
  bool requested;
}

class _PlanScreenState extends State<PlanScreen> {
  static const _green = Color(0xFF2EE6A6);
  static const _card = Color(0xFF0E1C30);

  _Usage? _usage;
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final json = await context.read<ApiClient>().get('/v1/usage');
      if (mounted) setState(() => _usage = _Usage(json));
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not load your plan. Check your connection and try again.');
    }
  }

  Future<void> _request() async {
    setState(() => _busy = true);
    try {
      await context.read<ApiClient>().post('/v1/usage/premium-request', {});
      if (mounted) setState(() => _usage?.requested = true);
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not send your request. Please try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _min(double v) => v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(1);

  Widget _meter(String label, double used, double limit) {
    final unlimited = limit <= 0;
    final value = unlimited ? 0.0 : (used / limit).clamp(0.0, 1.0);
    final left = unlimited ? null : (limit - used).clamp(0, limit);
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w600))),
              Text(unlimited ? '${_min(used)} min used' : '${_min(left!.toDouble())} of ${_min(limit)} min left',
                  style: const TextStyle(color: Colors.white70)),
            ],
          ),
          const SizedBox(height: 8),
          ClipRRect(
            borderRadius: BorderRadius.circular(6),
            child: LinearProgressIndicator(
              value: value,
              minHeight: 8,
              backgroundColor: const Color(0xFF173154),
              color: value >= 1 ? const Color(0xFFE23B4A) : _green,
            ),
          ),
        ],
      ),
    );
  }

  Widget _perk(String text) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Icon(Icons.check_circle, size: 18, color: _green),
            const SizedBox(width: 10),
            Expanded(child: Text(text)),
          ],
        ),
      );

  @override
  Widget build(BuildContext context) {
    final u = _usage;
    return Scaffold(
      appBar: AppBar(title: const Text('Plan and usage')),
      body: SafeArea(
        child: u == null
            ? Center(
                child: _error == null
                    ? const CircularProgressIndicator()
                    : Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(_error!, textAlign: TextAlign.center, style: const TextStyle(color: Color(0xFFE23B4A))),
                            const SizedBox(height: 16),
                            OutlinedButton(
                              onPressed: () {
                                setState(() => _error = null);
                                _load();
                              },
                              child: const Text('Try again'),
                            ),
                          ],
                        ),
                      ),
              )
            : ListView(
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
                children: [
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: _card,
                      borderRadius: BorderRadius.circular(18),
                      border: u.premium ? Border.all(color: _green) : null,
                    ),
                    child: Row(
                      children: [
                        Icon(u.premium ? Icons.workspace_premium : Icons.card_giftcard, color: _green, size: 32),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(u.premium ? 'Premium' : 'Free plan',
                                  style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
                              Text(u.premium ? 'Thank you for supporting TranslateLanguage.' : 'Free translated calls, every day.',
                                  style: const TextStyle(color: Colors.white70)),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 24),
                  _meter('Today', u.dayUsed, u.dayLimit),
                  _meter('This month', u.monthUsed, u.monthLimit),
                  const Text('Only the time you speak is counted. Limits reset at midnight UTC and on the 1st of the month.',
                      style: TextStyle(color: Colors.white54, fontSize: 12)),
                  if (!u.premium) ...[
                    const SizedBox(height: 28),
                    const Text('Go Premium', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
                    const SizedBox(height: 12),
                    _perk('Many more translated minutes every day and month'),
                    _perk('Keep talking when free calls are busy or used up'),
                    _perk('Supports the service so it can keep growing'),
                    const SizedBox(height: 16),
                    SizedBox(
                      width: double.infinity,
                      height: 52,
                      child: FilledButton.icon(
                        onPressed: u.requested || _busy ? null : _request,
                        icon: Icon(u.requested ? Icons.check : Icons.workspace_premium),
                        label: Text(u.requested ? 'Request received' : 'Request Premium'),
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      u.requested
                          ? 'We will contact you on your number when Premium is ready for you.'
                          : 'Payments are not open yet. Tell us you are interested and we will contact you.',
                      style: const TextStyle(color: Colors.white54, fontSize: 12),
                    ),
                  ],
                  if (_error != null) ...[
                    const SizedBox(height: 12),
                    Text(_error!, style: const TextStyle(color: Color(0xFFE23B4A))),
                  ],
                ],
              ),
      ),
    );
  }
}
