var expect = require('chai').expect;
var jwt = require('jsonwebtoken');
var auth = require('./auth');

describe('auth middleware', function () {
    var secret = process.env.PASSWORD || '0101';

    function authenticate(token) {
        var req = {
            headers: {
                authorization: token
            }
        };
        var res = {
            statusCode: null,
            body: null,
            status: function (statusCode) {
                this.statusCode = statusCode;
                return this;
            },
            json: function (body) {
                this.body = body;
                return this;
            }
        };
        var nextCalled = false;

        auth(req, res, function () {
            nextCalled = true;
        });

        return {req: req, res: res, nextCalled: nextCalled};
    }

    it('accepts HS256 tokens issued by the login route', function () {
        var result = authenticate(jwt.sign({id: 1}, secret, {algorithm: 'HS256'}));

        expect(result.nextCalled).to.equal(true);
        expect(result.req.user.id).to.equal(1);
    });

    it('rejects tokens signed with a different algorithm', function () {
        var result = authenticate(jwt.sign({id: 1}, secret, {algorithm: 'HS384'}));

        expect(result.nextCalled).to.equal(false);
        expect(result.res.statusCode).to.equal(401);
    });
});
