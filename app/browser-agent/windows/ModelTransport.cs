using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using MessageData = System.Collections.Generic.Dictionary<string, object>;

// Keep Windows proxy and certificate settings. Only the local coordinator can
// issue a request. Neither the renderer nor a redirect can choose its headers.
internal sealed class ModelTransport : IDisposable {
    readonly Dictionary<int,CancellationTokenSource> pending = new Dictionary<int,CancellationTokenSource>();
    readonly HttpClient client = new HttpClient(new HttpClientHandler {
        AllowAutoRedirect = false,
        UseCookies = false,
        AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
    }) { Timeout = TimeSpan.FromSeconds(180), MaxResponseContentBufferSize = 8 * 1024 * 1024 };

    internal async Task<object> PostAsync(int id, MessageData command) {
        var url = new Uri((string)command["url"], UriKind.Absolute);
        if (url.UserInfo.Length != 0 || url.Query.Length != 0 || url.Fragment.Length != 0 ||
            !(url.Scheme == "https" || url.Scheme == "http" &&
              (url.Host == "127.0.0.1" || url.Host == "[::1]" || url.Host == "localhost")))
            throw new InvalidOperationException();

        using (var request = new HttpRequestMessage(HttpMethod.Post, url))
        using (var stop = new CancellationTokenSource()) {
            request.Headers.ExpectContinue = false;
            var headers = (MessageData)command["headers"];
            foreach (string name in new [] { "authorization", "x-api-key", "anthropic-version" }) {
                object value;
                if (headers.TryGetValue(name, out value)) request.Headers.Add(name, (string)value);
            }
            request.Content = new StringContent((string)command["body"], Encoding.UTF8, "application/json");
            pending.Add(id, stop);
            try {
                using (var response = await client.SendAsync(request, stop.Token)) {
                    int status = (int)response.StatusCode;
                    if (status >= 300 && status < 400) throw new InvalidOperationException();
                    string body = await response.Content.ReadAsStringAsync();
                    return new { status, body, retryAfter = Convert.ToString(response.Headers.RetryAfter) };
                }
            } finally { pending.Remove(id); }
        }
    }

    internal void Cancel(int id) {
        CancellationTokenSource stop;
        if (pending.TryGetValue(id, out stop)) stop.Cancel();
    }

    public void Dispose() { client.Dispose(); }
}
