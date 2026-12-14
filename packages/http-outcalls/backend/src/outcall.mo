import Blob "mo:core/Blob";
import Text "mo:core/Text";
import Runtime "mo:core/Runtime";
import Int "mo:core/Int";
import Time "mo:core/Time";
import Array "mo:core/Array";
import { ic } "mo:ic";
import IC "mo:ic/Types";
import Call "mo:ic/Call";

module {
  public func transform(input : TransformationInput) : TransformationOutput {
    let response = input.response;
    {
      response with headers = [];
    };
  };

  public type TransformationInput = {
    context : Blob;
    response : IC.HttpRequestResult;
  };
  public type TransformationOutput = IC.HttpRequestResult;
  public type Transform = query TransformationInput -> async TransformationOutput;
  public type Header = {
    name : Text;
    value : Text;
  };
  public type Method = {
    #get;
    #head;
    #post;
    #put;
    #delete;
    #patch;
  };
  public type Request = {
    url : Text;
    method : Method;
    headers : [Header];
    body : ?Blob;
    maxResponseBytes : Nat64;
    transform : Transform;
  };
  public type Response = IC.HttpRequestResult;
  public let defaultMaxResponseBytes : Nat64 = 1_000_000;
  // Worst-case single-node transform fee under pricing v2: 5B query instructions / 13.
  let maxTransformCycles = 385_000_000;

  public func httpRequest(request : Request) : async Response {
    let headers = request.headers.concat([{
      name = "User-Agent";
      value = "caffeine.ai";
    }]);
    let maxResponseBytes = if (request.maxResponseBytes <= defaultMaxResponseBytes) {
      request.maxResponseBytes;
    } else {
      defaultMaxResponseBytes;
    };
    let args : IC.HttpRequestArgs = {
      url = request.url;
      max_response_bytes = ?(maxResponseBytes);
      headers;
      body = request.body;
      method = request.method;
      transform = ?{
        function = request.transform;
        context = Blob.fromArray([]);
      };
      is_replicated = ?false;
      pricing_version = ?2;
    };
    // `Call.Cost.httpRequest` calls legacy v1 `ic0.cost_http_request` because
    // `ic0.cost_http_request_v2` (`Prim.costHttpRequestV2`) needs moc >= 2.1.0
    // and is not wrapped by `ic@5.0.0`, while this package must compile on
    // both moc 1 and moc 2. Under `pricing_version = ?2`, 1x v1 can underfund
    // a call (up to ~1.31x on larger subnets due to quadratic response-byte
    // fees, and up to ~1.10x-1.27x on 13-/7-node subnets for small responses
    // from Candid overhead, higher N^2 base fee, and up to 18M RTT allowance),
    // failing after the HTTP call is sent. `1.5x` clears that ceiling and
    // `maxTransformCycles` covers the 5B/13 transform cap; unused cycles are
    // refunded (capped at `max_usage_fee`). Keep `fee == 0` -> 0 so Free /
    // Cloud Engine subnets (0 balance) do not trap on `with cycles`. Replace
    // with `cost_http_request_v2` once all targets are on moc >= 2.1.0.
    let fee = Call.Cost.httpRequest(args);
    let cycles = if (fee == 0) { 0 } else { fee * 3 / 2 + maxTransformCycles };
    await (with cycles) ic.http_request(args);
  };

  public func httpGetRequest(url : Text, extraHeaders : [Header], transform : Transform) : async Text {
    let httpResponse = await httpRequest({
      url;
      method = #get;
      headers = extraHeaders;
      body = null;
      maxResponseBytes = defaultMaxResponseBytes;
      transform;
    });
    httpResponse.body.decodeUtf8() ?? Runtime.trap("empty HTTP response");
  };

  public func httpPostRequest(url : Text, extraHeaders : [Header], body : Text, transform : Transform) : async Text {
    let headers = extraHeaders.concat([
      { name = "Idempotency-Key"; value = "Time-" # Time.now().toText() },
    ]);
    let httpResponse = await httpRequest({
      url;
      method = #post;
      headers;
      body = ?(body.encodeUtf8());
      maxResponseBytes = defaultMaxResponseBytes;
      transform;
    });
    httpResponse.body.decodeUtf8() ?? Runtime.trap("empty HTTP response");
  };
};
