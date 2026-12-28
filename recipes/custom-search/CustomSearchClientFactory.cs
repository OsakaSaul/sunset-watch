// Goes with CustomSearchAdapter.cs when the code uses Google's .NET library: HttpClientFactory = new CustomSearchClientFactory()
// Made with scriptsold.com/google-custom-search
using System.Net.Http;
using Google.Apis.Http;

public class CustomSearchClientFactory : HttpClientFactory
{
    protected override HttpMessageHandler CreateHandler(CreateHttpClientArgs args) => new CustomSearchHandler(base.CreateHandler(args));
}
