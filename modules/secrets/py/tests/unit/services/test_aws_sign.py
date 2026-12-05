from launchwright.secrets.services.aws_sign import AwsCredentials, SignTarget, authorization

# The get-vanilla case of the AWS SigV4 test suite (aws-sig-v4-test-suite), with its example keys.
EXAMPLE = AwsCredentials("AKIDEXAMPLE", "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY")
TARGET = SignTarget("us-east-1", "service", "20150830T123600Z")


def test_signs_the_get_vanilla_case_of_the_aws_test_suite() -> None:
    headers = {"Host": "example.amazonaws.com", "X-Amz-Date": TARGET.amz_date}
    assert authorization("GET", "/", "", headers, b"", EXAMPLE, TARGET) == (
        "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, "
        "SignedHeaders=host;x-amz-date, "
        "Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31"
    )


def test_signs_the_get_vanilla_query_case_of_the_aws_test_suite() -> None:
    headers = {"Host": "example.amazonaws.com", "X-Amz-Date": TARGET.amz_date}
    query = "Param2=value2&Param1=value1"
    assert authorization("GET", "/", query, headers, b"", EXAMPLE, TARGET) == (
        "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, "
        "SignedHeaders=host;x-amz-date, "
        "Signature=b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500"
    )
