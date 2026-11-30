import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import App from './App';
import * as pwa from './pwa/client';

describe('App initial workspace', () => {
  it('shows progress inside the badge while the app prepares its offline files', () => {
    const state: pwa.PwaState = { phase: 'preparing', canConvert: true };
    const getState = vi.spyOn(pwa, 'getPwaState').mockReturnValue(state);
    try {
      render(<App />);
      expect(screen.queryByLabelText('オフラインと更新の状態')).not.toBeInTheDocument();
      const badge = screen.getByText('オフライン準備中');
      expect(badge.querySelector('.offline-badge-spinner')).toHaveAttribute('aria-hidden', 'true');
    } finally {
      getState.mockRestore();
    }
  });

  it('uses the LPM-aligned app title and keeps usage boundaries compact', () => {
    render(<App />);

    const title = screen.getByRole('heading', { name: 'Local Document Preprocessor' });
    const privacyBadge = screen.getByLabelText('ファイルは端末内で処理');
    expect(title).toBeInTheDocument();
    expect(title.parentElement).toHaveClass('hero-title-row');
    expect(title.parentElement).toContainElement(privacyBadge);
    expect(screen.getByText('文書をテキストに変換します。')).toBeInTheDocument();
    expect(screen.queryByText('LOCAL DOCUMENT PREPROCESSOR')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '文書を選択' })).toBeInTheDocument();
    expect(screen.getByText('ファイルを選択')).toBeInTheDocument();
    expect(screen.getByText('文書は外部に送信しません。結果はタブを閉じる前に保存してください。')).toBeInTheDocument();
    expect(screen.getByText('画像だけのPDFからは文字を読み取れません。')).toBeInTheDocument();
    expect(screen.queryByText(/local-pii-masker/)).not.toBeInTheDocument();

    expect(screen.queryByText('送信・保存なし')).not.toBeInTheDocument();
    expect(screen.queryByText('OCR 非対応')).not.toBeInTheDocument();
    expect(screen.queryByText('PII 処理は別アプリ')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: '変換後は必ず原本と照合してください' }),
    ).not.toBeInTheDocument();
  });
});

// 機能: 抽出成功と空結果。非機能: URL取込だけが通信する。
// データ: 送信URLと抽出本文。UI: 入力方法切替後もURLと結果を保持する。
describe('Web page input', () => {
  it('retains the URL and extracted result across input mode changes', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({
      title: '抽出した記事',
      markdown: '## 本文\n\n変換結果です。',
    })));
    vi.stubGlobal('fetch', fetch);
    try {
      render(<App />);
      const modes = within(screen.getByRole('group', { name: '入力方法' }));
      const file = modes.getByRole('button', { name: 'ファイル' });
      const web = modes.getByRole('button', { name: 'Webページ' });
      expect(fetch).not.toHaveBeenCalled();

      fireEvent.click(web);
      const url = screen.getByLabelText('WebページURL');
      fireEvent.change(url, { target: { value: 'https://example.com/article#heading' } });
      fireEvent.click(screen.getByRole('button', { name: 'Markdownに変換' }));
      await screen.findByRole('heading', { name: '抽出した記事' });
      expect(fetch).toHaveBeenCalledWith('/api/web-page', expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ url: 'https://example.com/article' }),
      }));

      fireEvent.click(file);
      expect(screen.queryByRole('heading', { name: '抽出した記事' })).not.toBeInTheDocument();
      fireEvent.click(web);
      expect(url).toHaveValue('https://example.com/article#heading');
      expect(screen.getByRole('heading', { name: '抽出した記事' })).toBeInTheDocument();
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('displays an extraction error without rendering an exportable result', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: 'emptyPage' }), { status: 422 },
    )));
    try {
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: 'Webページ' }));
      fireEvent.change(screen.getByLabelText('WebページURL'), { target: { value: 'https://example.com/' } });
      fireEvent.click(screen.getByRole('button', { name: 'Markdownに変換' }));
      expect(await screen.findByText('ページは取得できましたが、本文を抽出できませんでした。')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Markdown をダウンロード' })).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
